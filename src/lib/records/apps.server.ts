// Apps published from DevStation, as DevStation records them.
//
// Every successful publish by a signed-in wallet is recorded here: the site,
// its address, who published it. That is what the leaderboard counts as
// "apps" and what the showcase lists, so neither depends on the runner being
// reachable. The showcase only lists an app its owner chose to show.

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
  /** "devstation": on DevStation's hosting; "own": the owner's Netlify account. */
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

const SITE_ID = /^[0-9a-z-]{6,64}$/i;
const ADDRESS = /^0x[0-9a-f]{40}$/;

/** Pure: insert or refresh one publish. */
export function upsertApp(
  doc: AppsDoc | null,
  app: Omit<PublishedApp, "showcase" | "publishedAt" | "updatedAt">,
  now: number,
): AppsDoc {
  const apps = [...(doc?.apps ?? [])];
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
  hosted: "devstation" | "own";
}): Promise<void> {
  const owner = input.owner.toLowerCase();
  if (!input.url || !SITE_ID.test(input.siteId) || !ADDRESS.test(owner)) return;
  if (!/^https:\/\//.test(input.url)) return;
  const store = await docStore("records");
  if (!store) return;
  try {
    await store.update<AppsDoc>(KEY, (doc) =>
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
    );
    refreshApps();
  } catch (err) {
    // A failed record must not fail the publish the person just made.
    console.error("[devstation] could not record a published app:", err);
  }
}

async function recordedApps(): Promise<PublishedApp[] | null> {
  const store = await docStore("records");
  if (!store) return null;
  try {
    return (await store.get<AppsDoc>(KEY))?.apps ?? [];
  } catch {
    return null;
  }
}

/** Pure: drop one app's record, only for the wallet that published it. */
export function removeApp(doc: AppsDoc | null, siteId: string, owner: string): AppsDoc {
  const o = owner.toLowerCase();
  return { apps: (doc?.apps ?? []).filter((a) => !(a.siteId === siteId && a.owner === o)) };
}

/** A site taken down no longer counts: not on the leaderboard, not in the
 *  showcase, not in the owner's list. */
export async function recordUnpublished(siteId: string, owner: string): Promise<void> {
  const store = await docStore("records");
  if (!store) return;
  try {
    await store.update<AppsDoc>(KEY, (doc) => removeApp(doc, siteId, owner));
    refreshApps();
  } catch (err) {
    console.error("[devstation] could not remove a published app's record:", err);
  }
}

const SITE_PREFIX = "site-";
let liveCache: { at: number; apps: PublishedApp[] } | null = null;

/** The recorded apps that are still published. An app on DevStation's own
 *  hosting whose site was taken down is left out (records made before
 *  unpublishing removed them, and any a failed removal left behind). */
async function allApps(): Promise<PublishedApp[] | null> {
  if (liveCache && Date.now() - liveCache.at < 30_000) return liveCache.apps;
  const apps = await recordedApps();
  if (!apps) return null;
  const { siteStore, readSite } = await import("@/lib/publish/sites.server");
  const sites = await siteStore();
  if (!sites) return apps;
  const ours = apps.filter((a) => a.hosted === "devstation" && a.siteId.startsWith(SITE_PREFIX));
  const gone = new Set<string>();
  await Promise.all(
    ours.map(async (a) => {
      const site = await readSite(sites, a.siteId.slice(SITE_PREFIX.length)).catch(() => undefined);
      if (site === null || (site && site.owner.toLowerCase() !== a.owner)) gone.add(a.siteId);
    }),
  );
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
  const apps = [...(doc?.apps ?? [])];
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
