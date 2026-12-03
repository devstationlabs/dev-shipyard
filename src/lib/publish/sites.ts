// Published apps at <name>.devstation.online: the naming rules, shared by the
// API that publishes and the handler that serves. Pure: no storage here (see
// sites.server.ts). netlify/edge-functions/app-hosts.ts imports this file
// too, so it must stay free of imports.

export const MAX_PUBLISH_FILES = 200;
/** A Netlify function takes at most about 6 MB per request, and the files
 *  arrive as JSON, so a published app is capped below that. */
export const MAX_PUBLISH_BYTES = 4 * 1024 * 1024;

/** Names that must never become a user's app: hosts DevStation uses, mail
 *  records, and names kept before somebody takes them. Apps share
 *  DevStation's domain, so a name that reads as DevStation's own (a login
 *  page, a wallet, QIE's products, a faucet) is a ready-made phishing page,
 *  and is kept too. */
export const RESERVED = new Set([
  // DevStation's own hosts and infrastructure.
  "www",
  "api",
  "app",
  "admin",
  "backend",
  "build",
  "cdn",
  "assets",
  "static",
  "docs",
  "doc",
  "ide",
  "remix",
  "console",
  "hackathon",
  "hackathons",
  "devclaw",
  "roots",
  // DevStation's other products, each at its own path today and kept free
  // for an address of its own.
  "marketplace",
  "showcase",
  "agent",
  "agents",
  "blog",
  "dashboard",
  "status",
  "explorer",
  "registry",
  "runner",
  "test",
  "staging",
  "dev",
  "preview",
  "internal",
  "root",
  "localhost",
  // Mail and DNS records.
  "mail",
  "send",
  "rsend",
  "resend",
  "smtp",
  "imap",
  "pop",
  "ftp",
  "ns1",
  "ns2",
  "dns",
  "noreply",
  "no-reply",
  "postmaster",
  "autoconfig",
  "autodiscover",
  // Accounts and sign-in: a page here would pass for DevStation's own.
  "wallet",
  "wallets",
  "login",
  "logout",
  "signin",
  "sign-in",
  "signup",
  "sign-up",
  "register",
  "auth",
  "oauth",
  "sso",
  "account",
  "accounts",
  "my",
  "profile",
  "verify",
  "verification",
  "secure",
  "security",
  "password",
  "recovery",
  "billing",
  "pay",
  "payments",
  // Help and the people behind DevStation.
  "help",
  "support",
  "official",
  "team",
  "staff",
  "moderator",
  "about",
  "contact",
  // QIE's products and the things a wallet drainer would pose as.
  "qie",
  "qiedex",
  "qielend",
  "qieid",
  "qie-id",
  "qiewallet",
  "qie-wallet",
  "faucet",
  "airdrop",
  "claim",
  "claims",
  "rewards",
  "bridge",
  "swap",
  "dex",
  "stake",
  "staking",
  "mint",
  "metamask",
  "walletconnect",
  "rabby",
  "trustwallet",
  "coinbase",
]);

/** Kept by their beginning: admin-panel, www2 and the like. */
const RESERVED_PREFIXES = ["admin", "www"];

/** Whether a cleaned label is kept from users: a reserved name, one that
 *  starts like one, a punycode label (xn--, which shows as another script and
 *  can spell "devstation" in look-alike letters) or one that names DevStation. */
export function isReservedLabel(label: string): boolean {
  if (RESERVED.has(label)) return true;
  if (RESERVED_PREFIXES.some((p) => label.startsWith(p))) return true;
  if (label.startsWith("xn--")) return true;
  return label.includes("devstation");
}

export interface SiteManifest {
  slug: string;
  /** The wallet that published it: only it may replace or remove the site. */
  owner: string;
  createdAt: number;
  updatedAt: number;
  fileCount: number;
  bytes: number;
  /** Which stored copy of the files is live (sites.server.ts). */
  version: string;
}

export type SlugState = "free" | "yours" | "taken" | "unusable";

export interface SlugStatus {
  slug: string | null;
  state: SlugState;
  reason?: "invalid" | "reserved";
  message?: string;
}

/** The label a name would become, before it is judged usable. */
export function cleanLabel(raw: string): string {
  return labelChars(raw.trim()).replace(/-$/, "");
}

/** cleanLabel while it is being typed: the same rules, except that a hyphen
 *  at the end stays, or nobody could type "my-app" one key at a time. Capped
 *  at the longest usable name. */
export function draftLabel(raw: string): string {
  return labelChars(raw).slice(0, 40);
}

function labelChars(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-/, "");
}

export function normaliseSlug(raw: string): string | null {
  const slug = cleanLabel(raw);
  if (slug.length < 2 || slug.length > 40) return null;
  if (isReservedLabel(slug)) return null;
  if (/^\d+$/.test(slug)) return null;
  return slug;
}

/** Whether a name can be had by `owner`, given who holds it now. */
export function judgeSlug(raw: string, owner: string, holder: string | null): SlugStatus {
  const label = cleanLabel(raw);
  if (isReservedLabel(label)) {
    return {
      slug: null,
      state: "unusable",
      reason: "reserved",
      message: `"${label}" is kept for DevStation itself. Try another name.`,
    };
  }
  const slug = normaliseSlug(raw);
  if (!slug) {
    return {
      slug: null,
      state: "unusable",
      reason: "invalid",
      message: "Use 2 to 40 letters, numbers or hyphens. Digits alone will not do.",
    };
  }
  if (!holder) return { slug, state: "free" };
  if (holder.toLowerCase() === owner.toLowerCase()) {
    return { slug, state: "yours", message: "Your app is already here. Publishing replaces it." };
  }
  return { slug, state: "taken", message: "That address is taken by another wallet." };
}

/** Addresses to try near a wanted one, best first. */
export function slugCandidates(raw: string, owner: string): string[] {
  const base = cleanLabel(raw).slice(0, 34).replace(/-+$/, "") || "my-app";
  const tail = /^0x[a-fA-F0-9]{40}$/.test(owner) ? owner.slice(2, 6).toLowerCase() : "";
  return [
    `${base}-2`,
    `${base}-3`,
    ...(tail ? [`${base}-${tail}`] : []),
    `${base}-app`,
    `${base}-live`,
    ...[4, 5, 6, 7, 8, 9].map((n) => `${base}-${n}`),
  ];
}

/**
 * A file path inside a published site, cleaned, or null when it could step
 * outside the site or is otherwise unsafe. Published apps are arbitrary user
 * content, so the path is treated as hostile input.
 */
export function cleanPath(path: string): string | null {
  if (!path || path.length > 300 || path.startsWith("/") || path.includes("\\")) return null;
  if (path.includes("\0")) return null;
  const parts = path.split("/");
  if (parts.some((p) => p === ".." || p === "." || p === "")) return null;
  return parts.join("/");
}

/**
 * The files as they will be stored, with index.html at the top. An app
 * whose files all sit in one folder (a zip of "my-app/", a build left in
 * "dist/") is lifted out of it, or it would publish and then answer 404 at
 * its own address. Anything else without a top-level index.html is refused.
 */
export function rootSiteFiles(
  files: Array<[string, string]>,
): { ok: true; files: Array<[string, string]> } | { ok: false; message: string } {
  if (files.some(([p]) => p === "index.html")) return { ok: true, files };
  const tops = new Set(files.map(([p]) => (p.includes("/") ? p.split("/")[0] : "")));
  if (tops.size === 1 && !tops.has("")) {
    const [top] = tops;
    const lifted = files.map(([p, body]): [string, string] => [p.slice(top.length + 1), body]);
    if (lifted.some(([p]) => p === "index.html")) return { ok: true, files: lifted };
  }
  return {
    ok: false,
    message:
      "A published app needs an index.html at the top of the site, next to its other files, not inside a folder.",
  };
}

/** Whether the last part of a path names a file type ("app.js", not "about"). */
export function hasExtension(path: string): boolean {
  return /\.[a-z0-9]{1,8}$/i.test(path.split("/").pop() ?? "");
}

/** The site file a request path asks for: "/" and folders mean index.html. */
export function requestedFile(urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0].split("#")[0]);
  } catch {
    return null;
  }
  let rel = decoded.replace(/^\/+/, "");
  if (rel === "" || rel.endsWith("/")) rel += "index.html";
  return cleanPath(rel);
}

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  txt: "text/plain; charset=utf-8",
  map: "application/json; charset=utf-8",
  webmanifest: "application/manifest+json",
};

export function contentTypeOf(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return TYPES[ext] ?? "application/octet-stream";
}

/** The app name in a published app's hostname, or null when the hostname
 *  is not one (DevStation's own hosts included). */
export function slugFromHost(host: string, domain: string): string | null {
  const name = host.toLowerCase().split(":")[0];
  const suffix = `.${domain.toLowerCase()}`;
  if (!domain || !name.endsWith(suffix)) return null;
  const label = name.slice(0, -suffix.length);
  if (!label || label.includes(".")) return null;
  const slug = normaliseSlug(label);
  return slug && slug === label ? slug : null;
}

/** Netlify's edge (netlify/edge-functions/app-hosts.ts) sends every request
 *  for an app's host to the server under this prefix, a path no static file
 *  has, so DevStation's own files (sw.js, icons, /_ds/) never answer there.
 *  The server takes it off again (serve.server.ts). */
export const APP_REWRITE_PREFIX = "/__ds_app";

/** Where the edge sends a request, or null to leave it alone: only a
 *  published app's host (the same rule as slugFromHost) is rewritten. */
export function edgeRewrite(url: URL, domain: string): string | null {
  if (!slugFromHost(url.host, domain)) return null;
  if (url.pathname === APP_REWRITE_PREFIX || url.pathname.startsWith(`${APP_REWRITE_PREFIX}/`))
    return null;
  return `${APP_REWRITE_PREFIX}${url.pathname}${url.search}`;
}

/** The path a request for an app asked for, with the edge's prefix taken off. */
export function appRequestPath(pathname: string): string {
  if (pathname === APP_REWRITE_PREFIX) return "/";
  if (pathname.startsWith(`${APP_REWRITE_PREFIX}/`))
    return pathname.slice(APP_REWRITE_PREFIX.length);
  return pathname;
}
