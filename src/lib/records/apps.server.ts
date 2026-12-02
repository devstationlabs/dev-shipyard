// Apps published from DevStation, as DevStation records them.
//
// Every publish whose address went live is recorded here: the site, its
// address, who published it. That is what the leaderboard counts as "apps"
// and what the showcase lists. The showcase only lists an app its owner chose
// to show. Taking a site down removes its record (recordUnpublished), so the
// record is the source of truth: reading it does not re-check every site.

import { docStore } from "./doc-store.server";

export interface PublishedApp {
  siteId: string;
  url: string;
  /** The app's name in DevStation. */
  name: string;
  /** The wallet that published it, lowercase. */
  owner: string;
  publishedAt: number;
  updatedAt: number;
  /** Always "devstation" now. "own" (the owner's Netlify account) came from
   *  the retired /api/apps-deploy, as did ids not starting "site-": such
   *  records are not counted or shown, and are dropped on the next write. */
  hosted: "devstation" | "own";
  /** Listed on the public showcase (the owner's choice). */
  showcase: boolean;
  /** One line the owner wrote for the showcase. */
  tagline?: string;
}

interface AppsDoc {
  apps: PublishedApp[];
}

const KEY = "apps/index";
/** Kept, newest first. Showcased apps are never the ones dropped. */
const MAX_APPS = 5000;

const SITE_ID = /^site-[0-9a-z-]{2,64}$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;

/** Whether a record is one of DevStation's own published sites. Records
 *  from the retired /api/apps-deploy (a Netlify site id, or the owner's own
 *  account) are not: nothing DevStation hosts or can take down. */
export function isHostedRecord(a: Pick<PublishedApp, "siteId" | "hosted">): boolean {
  return a.hosted === "devstation" && SITE_ID.test(a.siteId);
}

/** Attempts at recording before giving up: a busy index loses a compare-and-
 *  swap round now and then, and a publish must not silently go uncounted. */
const RECORD_TRIES = 4;

async function withRetry(what: string, work: () => Promise<unknown>): Promise<void> {
  for (let i = 1; i <= RECORD_TRIES; i++) {
    try {
      await work();
      return;
    } catch (err) {
      if (i === RECORD_TRIES) {
        console.error(`[devstation] ${what} failed after ${i} tries:`, err);
        return;
      }
      console.warn(`[devstation] ${what}: retrying (${i}):`, err);
      await new Promise((r) => setTimeout(r, 100 * i + Math.random() * 200));
    }
  }
}

/** Pure: insert or refresh one publish. */
export function upsertApp(
  doc: AppsDoc | null,
  app: Omit<PublishedApp, "showcase" | "publishedAt" | "updatedAt">,
  now: number,
): AppsDoc {
  const apps = (doc?.apps ?? []).filter(isHostedRecord);
  const i = apps.findIndex((a) => a.siteId === app.siteId);
  if (i >= 0) {
    // Only the wallet that first published a site can refresh its record.
    if (apps[i].owner !== app.owner) return { apps };
    apps[i] = { ...apps[i], url: app.url, name: app.name, updatedAt: now };
  } else {
    apps.push({ ...app, publishedAt: now, updatedAt: now, showcase: false });
  }
  if (apps.length > MAX_APPS) {
    apps.sort((a, b) => Number(b.showcase) - Number(a.showcase) || b.updatedAt - a.updatedAt);
    apps.length = MAX_APPS;
  }
  return { apps };
}

export async function recordPublished(input: {
  siteId: string;
  url: string | null;
  name: string;
  owner: string;
  hosted: "devstation";
}): Promise<void> {
  const owner = input.owner.toLowerCase();
  if (!input.url || !SITE_ID.test(input.siteId) || !ADDRESS.test(owner)) return;
  if (!/^https:\/\//.test(input.url)) return;
  const store = await docStore("records");
  if (!store) return;
  // A failed record must not fail the publish the person just made, but it
  // is retried and logged rather than dropped without a word.
  await withRetry(`recording ${input.siteId}`, () =>
    store.update<AppsDoc>(KEY, (doc) =>
      upsertApp(
        doc,
        {
          siteId: input.siteId,
          url: input.url!.slice(0, 300),
          name: input.name.slice(0, 80) || "App",
          owner,
          hosted: input.hosted,
        },
        Date.now(),
      ),
    ),
  );
  refreshApps();
}

async function recordedApps(): Promise<PublishedApp[] | null> {
  const store = await docStore("records");
  if (!store) return null;
  try {
    return ((await store.get<AppsDoc>(KEY))?.apps ?? []).filter(isHostedRecord);
  } catch {
    return null;
  }
}

/** Pure: drop one app's record, only for the wallet that published it. */
export function removeApp(doc: AppsDoc | null, siteId: string, owner: string): AppsDoc {
  const o = owner.toLowerCase();
  return {
    apps: (doc?.apps ?? []).filter(
      (a) => isHostedRecord(a) && !(a.siteId === siteId && a.owner === o),
    ),
  };
}

/** A site taken down no longer counts: not on the leaderboard, not in the
 *  showcase, not in the owner's list. */
export async function recordUnpublished(siteId: string, owner: string): Promise<void> {
  const store = await docStore("records");
  if (!store) return;
  await withRetry(`removing the record of ${siteId}`, () =>
    store.update<AppsDoc>(KEY, (doc) => removeApp(doc, siteId, owner)),
  );
  refreshApps();
}

const SITE_PREFIX = "site-";
/** Sites checked against the site store per cache miss: a bounded sample,
 *  not every record (that was one manifest read per app, up to 5000, each
 *  time the 30-second cache ran out). */
export const LIVENESS_SAMPLE = 10;
let liveCache: { at: number; apps: PublishedApp[] } | null = null;

/** Up to `n` items picked at random. */
function sample<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items;
  const picked = new Set<number>();
  while (picked.size < n) picked.add(Math.floor(Math.random() * items.length));
  return [...picked].map((i) => items[i]);
}

/**
 * The recorded apps. Unpublishing removes a record, so the records are
 * trusted as they are; a small random sample is still checked against the
 * site store, and any record whose site is gone (a removal that failed, or a
 * record from before removal existed) is dropped for good, so stray records
 * wear away without a full scan.
 */
async function allApps(): Promise<PublishedApp[] | null> {
  if (liveCache && Date.now() - liveCache.at < 30_000) return liveCache.apps;
  const apps = await recordedApps();
  if (!apps) return null;
  const gone = new Set<string>();
  const { siteStore, readSite } = await import("@/lib/publish/sites.server");
  const sites = await siteStore();
  if (sites) {
    await Promise.all(
      sample(apps, LIVENESS_SAMPLE).map(async (a) => {
        const site = await readSite(sites, a.siteId.slice(SITE_PREFIX.length)).catch(
          () => undefined,
        );
        if (site === null || (site && site.owner.toLowerCase() !== a.owner)) {
          gone.add(a.siteId);
          await recordUnpublished(a.siteId, a.owner);
        }
      }),
    );
  }
  const live = apps.filter((a) => !gone.has(a.siteId));
  liveCache = { at: Date.now(), apps: live };
  return live;
}

/** Forget the cached list, after a publish or unpublish. */
export function refreshApps(): void {
  liveCache = null;
}

/** Apps per wallet, for the leaderboard; optionally only those first
 *  published in [since, until). Null when the records cannot be read. */
export async function publishedCounts(window?: {
  since?: number;
  until?: number;
}): Promise<Record<string, number> | null> {
  const apps = await allApps();
  if (!apps) return null;
  const counts: Record<string, number> = {};
  for (const a of apps) {
    if (window?.since !== undefined && a.publishedAt < window.since) continue;
    if (window?.until !== undefined && a.publishedAt >= window.until) continue;
    counts[a.owner] = (counts[a.owner] ?? 0) + 1;
  }
  return counts;
}

/** What the public showcase shows: no internal ids beyond the site's. */
export interface ShowcaseApp {
  siteId: string;
  url: string;
  name: string;
  owner: string;
  tagline?: string;
  updatedAt: number;
}

export async function showcaseApps(limit = 120): Promise<ShowcaseApp[] | null> {
  const apps = await allApps();
  if (!apps) return null;
  return apps
    .filter((a) => a.showcase)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, limit)
    .map(({ siteId, url, name, owner, tagline, updatedAt }) => ({
      siteId,
      url,
      name,
      owner,
      tagline,
      updatedAt,
    }));
}

export async function appsOf(owner: string): Promise<PublishedApp[] | null> {
  const apps = await allApps();
  if (!apps) return null;
  const o = owner.toLowerCase();
  return apps.filter((a) => a.owner === o).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Pure: the owner shows or hides one of their apps. */
export function applyShowcase(
  doc: AppsDoc | null,
  owner: string,
  target: { siteId?: string; url?: string },
  show: boolean,
  tagline: string | undefined,
): { doc: AppsDoc; result: "ok" | "not_found" | "not_owner" } {
  const apps = (doc?.apps ?? []).filter(isHostedRecord);
  const norm = (u: string) => u.replace(/\/+$/, "").toLowerCase();
  const i = apps.findIndex((a) =>
    target.siteId ? a.siteId === target.siteId : !!target.url && norm(a.url) === norm(target.url),
  );
  if (i < 0) return { doc: { apps }, result: "not_found" };
  if (apps[i].owner !== owner.toLowerCase()) return { doc: { apps }, result: "not_owner" };
  apps[i] = {
    ...apps[i],
    showcase: show,
    tagline: tagline === undefined ? apps[i].tagline : tagline.trim().slice(0, 120) || undefined,
  };
  return { doc: { apps }, result: "ok" };
}

export async function setShowcase(
  owner: string,
  target: { siteId?: string; url?: string },
  show: boolean,
  tagline?: string,
): Promise<"ok" | "not_found" | "not_owner" | "unavailable"> {
  const store = await docStore("records");
  if (!store) return "unavailable";
  let result: "ok" | "not_found" | "not_owner" = "not_found";
  await store.update<AppsDoc>(KEY, (doc) => {
    const r = applyShowcase(doc, owner, target, show, tagline);
    result = r.result;
    return r.doc;
  });
  refreshApps();
  return result;
}
