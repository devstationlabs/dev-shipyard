// sitemap.xml and robots.txt, per hostname.
//
// One deployment serves four hosts (site-hosts.ts), so each host lists only
// its own pages, at the addresses visitors use there: docs.<root>/cli, not
// /docs/cli. With no root domain (local, a bare netlify.app URL) every page is
// listed at its plain path on the one host.
//
// Only public, indexable pages are listed: no account pages, no per-wallet or
// per-transaction pages, nothing behind sign-in.

import { FEATURED_HACKATHONS } from "@/lib/hackathons/featured";
import { hostKind, toPublicPath, type HostKind } from "@/lib/site-hosts";

/** Route paths (as the router knows them) for each part of the app. */
export const SITEMAP_ROUTES: Record<HostKind, string[]> = {
  site: ["/"],
  console: [
    "/learn",
    "/overview",
    "/start",
    "/explorer",
    "/activity",
    "/leaderboard",
    "/showcase",
    "/launchkit/marketplace",
    "/launchkit/marketplace/sell",
    "/launchkit/editor",
    "/launchkit/remix",
    "/launchkit/ai",
    "/launchkit/deploy",
    "/launchkit/plugins",
    "/routebook",
    "/routebook/labels",
    "/status",
  ],
  docs: [
    "/docs",
    "/docs/quickstart",
    "/docs/console",
    "/docs/launchkit",
    "/docs/editor",
    "/docs/remix",
    "/docs/ai",
    "/docs/coding-agent",
    "/docs/apps",
    "/docs/plugins",
    "/docs/marketplace",
    "/docs/selling",
    "/docs/dashboard",
    "/docs/explorer",
    "/docs/routebook",
    "/docs/labels",
    "/docs/registries",
    "/docs/verification",
    "/docs/leaderboard",
    "/docs/hackathons",
    "/docs/networks",
    "/docs/wallets",
    "/docs/qie-id",
    "/docs/cli",
    "/docs/cli/install",
    "/docs/cli/models",
    "/docs/cli/permissions",
    "/docs/cli/reference",
    "/docs/cli/sessions",
    "/docs/cli/troubleshooting",
    "/docs/cli/workspace",
    "/docs/faq",
  ],
  hackathon: [
    "/hackathons",
    "/hackathons/projects",
    "/hackathons/teams",
    "/hackathons/host",
    "/hackathons/terms",
    ...FEATURED_HACKATHONS.map((h) => `/hackathons/${h.id}`),
  ],
};

const xmlEscape = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

/** The page addresses to list for a request to `host`. */
export function sitemapUrls(origin: string, host: string, root?: string): string[] {
  const kind = hostKind(host, root);
  const routes = kind ? SITEMAP_ROUTES[kind] : [...new Set(Object.values(SITEMAP_ROUTES).flat())];
  const base = origin.replace(/\/+$/, "");
  const paths = [...new Set(routes.map((r) => toPublicPath(kind, r)))];
  return paths.map((p) => (p === "/" ? `${base}/` : `${base}${p}`));
}

export function sitemapXml(urls: string[]): string {
  const body = urls.map((u) => `  <url><loc>${xmlEscape(u)}</loc></url>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export function robotsTxt(origin: string): string {
  const base = origin.replace(/\/+$/, "");
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    "Disallow: /_serverFn/",
    "",
    `Sitemap: ${base}/sitemap.xml`,
    "",
  ].join("\n");
}

/** The origin a request was made to, https unless it is a local address. */
export function requestOrigin(request: Request): { origin: string; host: string } {
  const url = new URL(request.url);
  // The URL's own host, not a forwarded header: a caller cannot choose it.
  const host = url.host;
  const local = /^(localhost|127\.|\[::1\])/.test(host);
  return { origin: `${local ? url.protocol : "https:"}//${host}`, host };
}
