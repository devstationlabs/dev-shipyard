// Published apps at <name>.devstation.online: the naming rules, shared by the
// API that publishes and the handler that serves. Pure: no storage here (see
// sites.server.ts). The rules are the ones the runner used, so names already
// in use mean the same thing.

export const MAX_PUBLISH_FILES = 200;
/** A Netlify function takes at most about 6 MB per request, and the files
 *  arrive as JSON, so a published app is capped below that. */
export const MAX_PUBLISH_BYTES = 4 * 1024 * 1024;

/** Names that must never become a user's app: hosts DevStation uses, mail
 *  records, and names kept before somebody takes them. */
export const RESERVED = new Set([
  "www",
  "api",
  "app",
  "admin",
  "backend",
  "build",
  "cdn",
  "assets",
  "static",
  "mail",
  "send",
  "rsend",
  "resend",
  "smtp",
  "imap",
  "ftp",
  "ns1",
  "ns2",
  "dns",
  "docs",
  "doc",
  "ide",
  "remix",
  "console",
  "hackathon",
  "hackathons",
  "devclaw",
  "roots",
  "noreply",
  "blog",
  "dashboard",
  "status",
  "help",
  "support",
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
]);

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
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export function normaliseSlug(raw: string): string | null {
  const slug = cleanLabel(raw);
  if (slug.length < 2 || slug.length > 40) return null;
  if (RESERVED.has(slug)) return null;
  if (/^\d+$/.test(slug)) return null;
  return slug;
}

/** Whether a name can be had by `owner`, given who holds it now. */
export function judgeSlug(raw: string, owner: string, holder: string | null): SlugStatus {
  const label = cleanLabel(raw);
  if (RESERVED.has(label)) {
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
