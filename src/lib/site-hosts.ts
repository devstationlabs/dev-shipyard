// One deployment, four front doors.
//
//   devstation.online             the landing page
//   docs.devstation.online        the documentation, at clean URLs (/cli, not /docs/cli)
//   console.devstation.online     the console
//   hackathon.devstation.online   DevStation Hackathons, at clean URLs (/qie-3,
//                                 not /hackathons/qie-3), with its own accounts
//
// Netlify serves every hostname from the same site, so the hostname decides
// which part of the app a visitor sees. The router rewrites rather than
// redirects: the address bar keeps saying docs.devstation.online/cli while the
// route underneath is /docs/cli.
//
// With no root domain configured (local development, the app-builder preview,
// a bare netlify.app URL) none of this applies and the app is one host with
// every page at its plain path, so nothing points at a domain that is not
// serving the code being worked on.

export type HostKind = "site" | "docs" | "console" | "hackathon";

/** Set only on the production site, as a build-time env var. */
export const ROOT_DOMAIN = String(import.meta.env.VITE_ROOT_DOMAIN ?? "")
  .trim()
  .toLowerCase();

// --- Domains -----------------------------------------------------------------
//
// Everything that names a domain reads it from here, so DevStation can run on
// a QIE domain (or a staging host) by configuration alone:
//
//   VITE_ROOT_DOMAIN    landing at <root>, console.<root>, docs.<root>
//                       (unset: one host, every page at its plain path)
//   VITE_PUBLIC_DOMAIN  the single host when there is no root domain, e.g.
//                       devstation.qie.digital; used for absolute links
//   VITE_APPS_DOMAIN    where published apps live: <name>.<apps domain>
//
// With none of them set, links point at devstation.online, the production
// deployment, rather than at nothing.

const env = (v: unknown) =>
  String(v ?? "")
    .trim()
    .toLowerCase();
const PRODUCTION_DOMAIN = "devstation.online";

/** The domain DevStation is reached at, for absolute links: the share image,
 *  the install script, the credit in generated apps. */
export const PUBLIC_DOMAIN =
  ROOT_DOMAIN || env(import.meta.env.VITE_PUBLIC_DOMAIN) || PRODUCTION_DOMAIN;

/** https://<public domain>, no trailing slash. */
export const PUBLIC_SITE_URL = `https://${PUBLIC_DOMAIN}`;

/** Where the console is served: console.<root>, or the single public host. */
export const CONSOLE_ORIGIN = ROOT_DOMAIN ? `https://console.${ROOT_DOMAIN}` : PUBLIC_SITE_URL;

/** Published apps live at <name>.<APPS_DOMAIN>. */
export const APPS_DOMAIN =
  env(import.meta.env.VITE_APPS_DOMAIN) || ROOT_DOMAIN || PRODUCTION_DOMAIN;

/** The address of a published app. */
export function appUrl(slug: string, domain = APPS_DOMAIN): string {
  return `https://${slug}.${domain}`;
}

/** The app name in a published app's address, or null when it is not one. */
export function appSlugFromUrl(url: string, domain = APPS_DOMAIN): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    const suffix = `.${domain}`;
    if (!host.endsWith(suffix)) return null;
    const slug = host.slice(0, -suffix.length);
    return /^[a-z0-9-]+$/.test(slug) ? slug : null;
  } catch {
    return null;
  }
}

/** Paths that are never pages: API routes, server functions and files. They
 *  resolve the same way on every hostname. */
export function isPassthrough(pathname: string): boolean {
  return (
    pathname.startsWith("/api/") ||
    pathname === "/api" ||
    pathname.startsWith("/_serverFn") ||
    /\/[^/]+\.[a-z0-9]{1,8}$/i.test(pathname)
  );
}

const isDocsPath = (p: string) => p === "/docs" || p.startsWith("/docs/");
/** The hackathon app's routes all live under /hackathons. */
export const isHackathonPath = (p: string) => p === "/hackathons" || p.startsWith("/hackathons/");

export function hostKind(host: string, root = ROOT_DOMAIN): HostKind | null {
  if (!root) return null;
  const name = host.split(":")[0].toLowerCase();
  if (name === root || name === `www.${root}`) return "site";
  if (name === `docs.${root}`) return "docs";
  if (name === `console.${root}`) return "console";
  if (name === `hackathon.${root}`) return "hackathon";
  return null;
}

/** What console.devstation.online/ opens on: the tutorials workspace, so a
 *  newcomer lands somewhere they can start learning straight away. The
 *  overview stays at /overview. */
export const CONSOLE_HOME = "/learn";

/** Router input: the address a visitor typed, to the route that serves it. */
export function toInternalPath(kind: HostKind | null, pathname: string): string {
  if (kind === "docs") {
    if (isPassthrough(pathname) || isDocsPath(pathname)) return pathname;
    return pathname === "/" ? "/docs" : `/docs${pathname}`;
  }
  if (kind === "hackathon") {
    if (isPassthrough(pathname) || isHackathonPath(pathname)) return pathname;
    return pathname === "/" ? "/hackathons" : `/hackathons${pathname}`;
  }
  if (kind === "console" && pathname === "/") return CONSOLE_HOME;
  return pathname;
}

/** Router output: a route, to the address shown for it on this hostname. */
export function toPublicPath(kind: HostKind | null, pathname: string): string {
  if (kind === "docs" && isDocsPath(pathname)) return pathname.slice("/docs".length) || "/";
  if (kind === "hackathon" && isHackathonPath(pathname)) {
    return pathname.slice("/hackathons".length) || "/";
  }
  if (kind === "console" && pathname === CONSOLE_HOME) return "/";
  return pathname;
}

function on(sub: "" | "docs" | "console" | "hackathon", path: string, root: string): string {
  const clean = path.startsWith("/") ? path : `/${path}`;
  if (!root) return clean;
  return `https://${sub ? `${sub}.` : ""}${root}${clean === "/" ? "" : clean}`;
}

/** A docs route (/docs/...) as a link that works from any hostname. */
export function docsHref(path = "/docs", root = ROOT_DOMAIN): string {
  const internal = isDocsPath(path) ? path : `/docs${path === "/" ? "" : path}`;
  if (!root) return internal;
  return on("docs", internal.slice("/docs".length) || "/", root);
}

/** A console route as a link that works from any hostname. */
export function consoleHref(path = CONSOLE_HOME, root = ROOT_DOMAIN): string {
  if (!root) return path;
  return on("console", path === CONSOLE_HOME ? "/" : path, root);
}

/** Where the Coding Agent lives: its own section of the console. */
export const CODING_AGENT_PATH = "/agent";

/** The Coding Agent as a link that works from any hostname
 *  (console.<root>/agent in production). Every "Coding Agent" entry point,
 *  and the old /launchkit/coding-agent address, goes here; the agent's old
 *  site, roots.<root>, redirects here too (lib/coding-agent/roots-redirect.ts). */
export const CODING_AGENT_URL = consoleHref(CODING_AGENT_PATH);

/** A hackathon app route (/hackathons/...) as a link that works from any
 *  hostname: hackathon.<root>/... in production. */
export function hackathonHref(path = "/hackathons", root = ROOT_DOMAIN): string {
  const internal = isHackathonPath(path) ? path : `/hackathons${path === "/" ? "" : path}`;
  if (!root) return internal;
  return on("hackathon", internal.slice("/hackathons".length) || "/", root);
}

/** The landing page. */
export function siteHref(path = "/", root = ROOT_DOMAIN): string {
  return on("", path, root);
}

/**
 * Where a request that landed on the wrong hostname belongs, or null.
 *
 * Old links keep working: devstation.online/overview goes to the console, and
 * a docs page asked for on the console goes to the docs site. Takes the route
 * path (after the input rewrite).
 */
export function crossHostTarget(
  host: string,
  internalPath: string,
  search = "",
  root = ROOT_DOMAIN,
): string | null {
  const kind = hostKind(host, root);
  if (!kind || isPassthrough(internalPath)) return null;
  const query = search && search !== "?" ? (search.startsWith("?") ? search : `?${search}`) : "";
  // The hackathon app lives on its own host; its pages asked for anywhere
  // else go there, and other pages asked for there go where they live.
  if (kind !== "hackathon" && isHackathonPath(internalPath)) {
    return hackathonHref(internalPath, root) + query;
  }
  if (kind === "hackathon") {
    if (isHackathonPath(internalPath)) return null;
    if (isDocsPath(internalPath)) return docsHref(internalPath, root) + query;
    return consoleHref(internalPath, root) + query;
  }
  if (kind === "site") {
    if (isDocsPath(internalPath)) return docsHref(internalPath, root) + query;
    if (internalPath !== "/") return consoleHref(internalPath, root) + query;
    return null;
  }
  if (kind === "console") {
    if (isDocsPath(internalPath)) return docsHref(internalPath, root) + query;
    return null;
  }
  // docs: every public path maps into /docs, so anything else came from an
  // in-app link to a console page.
  if (!isDocsPath(internalPath)) return consoleHref(internalPath, root) + query;
  return null;
}
