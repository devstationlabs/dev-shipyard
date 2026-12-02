// Marketplace clones and downloads, kept by the console itself when the
// runner is not reachable (it used to be the only place they were counted,
// so a console without the runner showed "Missing: Clones").
//
// The same rule as the runner (services/runner/src/activity.ts): one count
// per person, per listing, per action, per UTC day.

import { docStore, utcDay } from "./doc-store.server";

export interface ListingActivity {
  clone: number;
  download: number;
}

interface CountsDoc {
  counts: Record<string, ListingActivity>;
}
interface SeenDoc {
  seen: Record<string, 1>;
}

// m-<n> is a Mainnet marketplace listing, m-<chain>-<n> one on another network.
const LISTING_ID = /^(?:b-[a-z0-9-]{1,80}|m-(?:\d{1,9}-)?\d{1,9}|t-\d{1,9})$/;
/** Visitors remembered per day; past this, later ones are counted again. */
const MAX_SEEN_PER_DAY = 50_000;

/** Pure: record a visitor for today; false when already seen. */
export function markSeen(doc: SeenDoc | null, key: string): { doc: SeenDoc; fresh: boolean } {
  const seen = { ...(doc?.seen ?? {}) };
  if (seen[key]) return { doc: { seen }, fresh: false };
  if (Object.keys(seen).length < MAX_SEEN_PER_DAY) seen[key] = 1;
  return { doc: { seen }, fresh: true };
}

export function addCount(
  doc: CountsDoc | null,
  listing: string,
  action: "clone" | "download",
): CountsDoc {
  const counts = { ...(doc?.counts ?? {}) };
  const entry = { ...(counts[listing] ?? { clone: 0, download: 0 }) };
  entry[action] += 1;
  counts[listing] = entry;
  return { counts };
}

/** True when counted, false when this person was already counted today,
 *  null when the console has nowhere to keep it. */
export async function recordActivity(
  listing: string,
  action: "clone" | "download",
  who: string,
): Promise<boolean | null> {
  if (!LISTING_ID.test(listing)) return false;
  const store = await docStore("records");
  if (!store) return null;
  try {
    let fresh = false;
    await store.update<SeenDoc>(`activity/seen/${utcDay()}`, (doc) => {
      const r = markSeen(doc, `${listing}|${action}|${who.toLowerCase()}`);
      fresh = r.fresh;
      return r.doc;
    });
    if (!fresh) return false;
    await store.update<CountsDoc>("activity/counts", (doc) => addCount(doc, listing, action));
    return true;
  } catch (err) {
    console.error("[devstation] could not record marketplace activity:", err);
    return null;
  }
}

export async function readActivity(): Promise<Record<string, ListingActivity> | null> {
  const store = await docStore("records");
  if (!store) return null;
  try {
    return (await store.get<CountsDoc>("activity/counts"))?.counts ?? {};
  } catch {
    return null;
  }
}

/** Two sources of activity added together; null only when both are. */
export function mergeCounts(
  a: Record<string, ListingActivity> | null,
  b: Record<string, ListingActivity> | null,
): Record<string, ListingActivity> | null {
  if (!a && !b) return null;
  const out: Record<string, ListingActivity> = {};
  for (const src of [a, b]) {
    for (const [k, v] of Object.entries(src ?? {})) {
      const cur = out[k] ?? { clone: 0, download: 0 };
      out[k] = {
        clone: cur.clone + (Number(v.clone) || 0),
        download: cur.download + (Number(v.download) || 0),
      };
    }
  }
  return out;
}
