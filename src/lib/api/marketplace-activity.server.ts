// Reading and recording what DevStation counts itself: clones and downloads of
// marketplace listings, and how many apps each wallet has published. Both are
// kept in the console's own records (lib/records). Never imported by the
// browser.

export interface ListingActivity {
  clone: number;
  download: number;
}

/** Clones and downloads per listing id (b-…, m-…, t-…), or null when the
 *  records cannot be read. */
export async function readListingActivity(): Promise<Record<string, ListingActivity> | null> {
  const { readActivity } = await import("@/lib/records/activity.server");
  return readActivity();
}

/** Published apps per lowercased wallet, or null when the records cannot be read. */
export async function readPublishedAppCounts(window?: {
  since?: number;
  until?: number;
}): Promise<Record<string, number> | null> {
  const { publishedCounts } = await import("@/lib/records/apps.server");
  return publishedCounts(window);
}

export async function recordListingActivity(input: {
  listing: string;
  action: "clone" | "download";
  caller: string;
  wallet: string | null;
}): Promise<{ ok: boolean; counted: boolean }> {
  const { recordActivity } = await import("@/lib/records/activity.server");
  const counted = await recordActivity(input.listing, input.action, input.wallet ?? input.caller);
  return { ok: counted !== null, counted: counted === true };
}
