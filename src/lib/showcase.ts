import { rankBuilders, type ActivityCounts, type BoardEntry } from "@/lib/leaderboard";

// The pure parts of the Showcase page (src/routes/showcase.tsx): combining the
// two networks' boards, searching and sorting apps, the hero's figures, and
// the generated covers apps get when no live preview can be framed.

export interface ShowcaseApp {
  siteId: string;
  url: string;
  name: string;
  owner: string;
  tagline?: string;
  updatedAt: number;
}

export type AppSort = "newest" | "name";

/** An app's host for display, or the raw URL when it does not parse. */
export function appHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Apps whose name, tagline or host contain every word of the query. */
export function filterApps(apps: readonly ShowcaseApp[], query: string): ShowcaseApp[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...apps];
  return apps.filter((a) => {
    const hay = `${a.name} ${a.tagline ?? ""} ${appHost(a.url)}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function sortApps(apps: readonly ShowcaseApp[], sort: AppSort): ShowcaseApp[] {
  const out = [...apps];
  if (sort === "name") {
    out.sort(
      (a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) ||
        b.updatedAt - a.updatedAt,
    );
  } else {
    out.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
  }
  return out;
}

/** The most recently updated app: the page's spotlight. */
export function spotlightApp(apps: readonly ShowcaseApp[]): ShowcaseApp | null {
  return sortApps(apps, "newest")[0] ?? null;
}

/**
 * Both QIE networks' boards, added up and ranked again with the leaderboard's
 * own formula. Apps and clones are DevStation's records, the same on both
 * boards, so they are taken once; everything else is per network, so it is
 * added. Every builder is kept: the page decides how many to show.
 */
export function combineBoards(
  boards: ReadonlyArray<ReadonlyArray<Pick<BoardEntry, "address" | "counts">>>,
): BoardEntry[] {
  const sum: Record<string, Partial<ActivityCounts>> = {};
  for (const entries of boards) {
    for (const e of entries) {
      const cur = (sum[e.address] ??= {});
      for (const [k, v] of Object.entries(e.counts) as Array<[keyof ActivityCounts, number]>) {
        cur[k] = k === "apps" || k === "clones" ? Math.max(cur[k] ?? 0, v) : (cur[k] ?? 0) + v;
      }
    }
  }
  return rankBuilders(sum, Object.keys(sum).length);
}

export interface ShowcaseStats {
  apps: number | null;
  builders: number | null;
  contracts: number | null;
}

/** The hero's figures; null where the source has not answered. */
export function showcaseStats(
  apps: readonly ShowcaseApp[] | undefined,
  builders: readonly BoardEntry[] | undefined,
): ShowcaseStats {
  return {
    apps: apps ? apps.length : null,
    builders: builders ? builders.length : null,
    contracts: builders ? builders.reduce((n, b) => n + (b.counts.contracts ?? 0), 0) : null,
  };
}

function hash(seed: string): number {
  // FNV-1a: small, stable, and spreads similar names apart.
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A deterministic cover for an app: the same app always gets the same one. */
export function coverFor(seed: string): { hueA: number; hueB: number; angle: number } {
  const h = hash(seed);
  const hueA = h % 360;
  // The second hue sits 25-70 degrees away: related, never muddy.
  const hueB = (hueA + 25 + ((h >>> 9) % 45)) % 360;
  const angle = 100 + ((h >>> 17) % 140);
  return { hueA, hueB, angle };
}

/** One or two letters for an app's cover. */
export function monogram(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .split(/[\s-]+/)
    .filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/**
 * Whether a live preview can be framed. Published apps only allow the console
 * itself as a frame ancestor (lib/publish/serve.server.ts), so anywhere else
 * (a preview deploy, localhost) the frame would show the browser's refusal:
 * the generated cover is shown instead.
 */
export function canFramePreview(
  url: string,
  pageOrigin: string | null,
  consoleOrigin: string,
  appsDomain: string,
): boolean {
  if (!pageOrigin || pageOrigin !== consoleOrigin) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname.endsWith(`.${appsDomain}`);
  } catch {
    return false;
  }
}
