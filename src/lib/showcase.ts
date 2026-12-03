// The pure parts of the Showcase page (src/routes/showcase.tsx): searching and
// sorting apps, and the generated covers they are shown with.

export interface ShowcaseApp {
  siteId: string;
  url: string;
  name: string;
  owner: string;
  tagline?: string;
  updatedAt: number;
  /** Present when `owner` is a DevStation account rather than a wallet (a
   *  Coding Agent builder who has not linked one): their name, or "". */
  builder?: string;
  /** "agent" for an app built and published with the Coding Agent. */
  via?: "agent";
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
