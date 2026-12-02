// Where published apps live: the console's own store (Netlify Blobs in
// production, a folder elsewhere).
//
//   site/<slug>                      the manifest: owner, sizes, live version
//   file/<slug>/<version>/<sha256>   one file of one version: { path, body }
//   owner/<wallet>                   the slugs a wallet has published
//
// A publish writes every file under a new version, then switches the manifest
// to it in one compare-and-swap, so a publish that fails halfway never leaves
// a half-replaced site being served. Only the wallet in the manifest may
// replace or remove a site.
//
// Files are not kept after they stop being served: a republish deletes the
// version it replaced, and taking a site down deletes all of its files,
// leaving only a tombstone that says when (no owner, no content).

import { docStore, type DocStore } from "@/lib/records/doc-store.server";
import {
  MAX_PUBLISH_BYTES,
  MAX_PUBLISH_FILES,
  cleanPath,
  contentTypeOf,
  hasExtension,
  judgeSlug,
  normaliseSlug,
  requestedFile,
  rootSiteFiles,
  slugCandidates,
  type SiteManifest,
  type SlugStatus,
} from "./sites";

const STORE = "published-sites";
const siteKey = (slug: string) => `site/${slug}`;
/** Web Crypto rather than node:crypto: the builder dashboard's module graph
 *  reaches this file from code the browser bundle also contains. */
async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
const versionPrefix = (slug: string, version: string) => `file/${slug}/${version}/`;
const fileKey = async (slug: string, version: string, path: string) =>
  `${versionPrefix(slug, version)}${await sha256(path)}`;
const randomHex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const ownerKey = (wallet: string) => `owner/${wallet.toLowerCase()}`;

/** Files written at once. Each key is new (a fresh version), so plain writes
 *  need no compare-and-swap; the bound keeps a 200-file app from opening 200
 *  requests to Blobs together. */
const WRITE_CONCURRENCY = 8;
/** A version this old that is not live is a leftover (a publish that failed
 *  before the switch, or one from before old versions were deleted): no
 *  publish takes this long, so it cannot be one still in flight. */
const STALE_VERSION_MS = 15 * 60 * 1000;

/** A removed site leaves this behind, so the name's history is kept without
 *  keeping who published it or what it said. */
interface Removed {
  removedAt: number;
}
type SiteDoc = SiteManifest | Removed;
const live = (d: SiteDoc | null): SiteManifest | null => (d && "slug" in d ? d : null);

export async function siteStore(): Promise<DocStore | null> {
  return docStore(STORE);
}

export async function readSite(store: DocStore, slug: string): Promise<SiteManifest | null> {
  const clean = normaliseSlug(slug);
  return clean ? live(await store.get<SiteDoc>(siteKey(clean))) : null;
}

export async function slugStatus(
  store: DocStore,
  raw: string,
  owner: string,
): Promise<SlugStatus & { suggestions: string[] }> {
  const clean = normaliseSlug(raw);
  const holder = clean ? ((await readSite(store, clean))?.owner ?? null) : null;
  const status = judgeSlug(raw, owner, holder);
  const settled = status.state === "free" || status.state === "yours";
  return { ...status, suggestions: settled ? [] : await suggest(store, raw, owner, 3) };
}

async function suggest(store: DocStore, raw: string, owner: string, count: number) {
  const out: string[] = [];
  for (const candidate of slugCandidates(raw, owner)) {
    if (out.length >= count) break;
    const slug = normaliseSlug(candidate);
    if (!slug || out.includes(slug)) continue;
    if (!(await readSite(store, slug))) out.push(slug);
  }
  return out;
}

/** Runs `work` over `items`, at most `limit` at a time. */
async function inParallel<T>(items: T[], limit: number, work: (item: T) => Promise<unknown>) {
  let next = 0;
  const lane = async () => {
    while (next < items.length) await work(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}

/** When a version was made: its name starts with the time in base 36. */
function versionTime(version: string): number {
  const t = Number.parseInt(version.slice(0, -8), 36);
  return Number.isFinite(t) ? t : 0;
}

/**
 * Deletes a site's files that nobody serves: every file of `drop`, and any
 * other version except `keep` that is old enough to be a leftover. Best
 * effort: a file left behind costs storage, never correctness.
 */
async function pruneFiles(
  store: DocStore,
  slug: string,
  keep: string | null,
  drop: string | null,
  now: number,
): Promise<void> {
  try {
    const keys = await store.list(`file/${slug}/`);
    const doomed = keys.filter((key) => {
      const version = key.split("/")[2] ?? "";
      if (version === keep) return false;
      return version === drop || now - versionTime(version) > STALE_VERSION_MS;
    });
    await inParallel(doomed, WRITE_CONCURRENCY, (key) => store.delete(key));
  } catch (err) {
    console.error(`[devstation] could not delete old files of ${slug}:`, err);
  }
}

export interface PublishResult {
  ok: boolean;
  slug?: string;
  url?: string;
  message?: string;
  renamedFrom?: string;
}

class Taken extends Error {}

export async function publishSite(
  store: DocStore,
  input: { slug: string; files: Record<string, string>; owner: string; fallback?: boolean },
  domain: string,
  now = Date.now(),
): Promise<PublishResult> {
  let slug = normaliseSlug(input.slug);
  if (!slug)
    return {
      ok: false,
      message: "That name cannot be used. Try 2-40 letters, numbers or hyphens.",
    };
  const entries = Object.entries(input.files);
  if (entries.length === 0) return { ok: false, message: "There is nothing to publish yet." };
  if (entries.length > MAX_PUBLISH_FILES)
    return { ok: false, message: `Too many files (limit ${MAX_PUBLISH_FILES}).` };
  const encoder = new TextEncoder();
  const bytes = entries.reduce((n, [, c]) => n + encoder.encode(c).length, 0);
  if (bytes > MAX_PUBLISH_BYTES)
    return { ok: false, message: "That app is too large to publish (limit 4 MB)." };
  const cleaned: Array<[string, string]> = [];
  for (const [path, body] of entries) {
    const clean = cleanPath(path);
    if (!clean) return { ok: false, message: `Refusing to write outside the site: ${path}` };
    cleaned.push([clean, body]);
  }
  const rooted = rootSiteFiles(cleaned);
  if (!rooted.ok) return { ok: false, message: rooted.message };
  const files = rooted.files;

  let renamedFrom: string | undefined;
  const holder = (await readSite(store, slug))?.owner;
  if (holder && holder.toLowerCase() !== input.owner.toLowerCase()) {
    if (!input.fallback) return { ok: false, message: "That name is taken by another wallet." };
    const free = (await suggest(store, slug, input.owner, 1))[0];
    if (!free)
      return {
        ok: false,
        message: "That name is taken, and no address near it is free. Try a different one.",
      };
    renamedFrom = slug;
    slug = free;
  }

  // Files first, under a version nobody serves yet.
  const version = `${now.toString(36)}${randomHex(4)}`;
  await inParallel(files, WRITE_CONCURRENCY, async ([path, body]) =>
    store.set(await fileKey(slug!, version, path), { path, body }),
  );
  // Then the switch, refused if someone else claimed the name meanwhile.
  let replaced = null as string | null;
  try {
    await store.update<SiteDoc>(siteKey(slug), (cur) => {
      const was = live(cur);
      if (was && was.owner.toLowerCase() !== input.owner.toLowerCase()) throw new Taken();
      replaced = was?.version ?? null;
      return {
        slug: slug!,
        owner: input.owner,
        createdAt: was?.createdAt ?? now,
        updatedAt: now,
        fileCount: files.length,
        bytes,
        version,
      };
    });
  } catch (err) {
    // Nobody will ever serve the files just written.
    await pruneFiles(store, slug, null, version, now);
    if (err instanceof Taken)
      return { ok: false, message: "That name was just taken by another wallet." };
    throw err;
  }
  // The version this one replaced is no longer served by anyone.
  await pruneFiles(store, slug, version, replaced, now);
  await store.update<{ slugs: string[] }>(ownerKey(input.owner), (cur) => ({
    slugs: [slug!, ...(cur?.slugs ?? []).filter((s) => s !== slug)].slice(0, 500),
  }));
  return { ok: true, slug, url: `https://${slug}.${domain}`, renamedFrom };
}

export async function unpublishSite(
  store: DocStore,
  slug: string,
  owner: string,
  now = Date.now(),
): Promise<boolean> {
  const clean = normaliseSlug(slug);
  if (!clean) return false;
  let removed = null as string | null;
  await store.update<SiteDoc>(siteKey(clean), (cur) => {
    const was = live(cur);
    removed = null;
    if (!was || was.owner.toLowerCase() !== owner.toLowerCase()) return cur as SiteDoc;
    removed = was.version;
    return { removedAt: now };
  });
  if (removed === null) return false;
  // The content goes with the site: only the tombstone above is kept.
  await pruneFiles(store, clean, null, removed, now);
  await store.update<{ slugs: string[] }>(ownerKey(owner), (cur) => ({
    slugs: (cur?.slugs ?? []).filter((s) => s !== clean),
  }));
  return true;
}

export async function sitesFor(store: DocStore, owner: string): Promise<SiteManifest[]> {
  const slugs = (await store.get<{ slugs: string[] }>(ownerKey(owner)))?.slugs ?? [];
  const sites = await Promise.all(slugs.map((s) => readSite(store, s)));
  return sites
    .filter((m): m is SiteManifest => !!m && m.owner.toLowerCase() === owner.toLowerCase())
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export type ServedFile =
  | { kind: "file"; status: 200 | 404; body: string; contentType: string }
  | { kind: "redirect"; location: string }
  /** The site exists but has nothing at this path (and no 404.html). */
  | { kind: "missing" };

/**
 * One request against a published site, or null when there is no site.
 *
 *  - A file the app has is served as is.
 *  - "/docs" with no slash, when the app has docs/index.html, redirects to
 *    "/docs/", so the page's relative links resolve inside its folder.
 *  - Any other path without a file type ("/dashboard/settings") is a route
 *    of a single-page app and is answered with index.html.
 *  - A missing file WITH a type ("/logo.png", "/app.js") is a 404, using the
 *    app's own 404.html when it has one: answering index.html with 200 there
 *    hands a script tag HTML and hides the broken link.
 */
export async function serveSiteFile(
  store: DocStore,
  slug: string,
  urlPath: string,
): Promise<ServedFile | null> {
  const site = await readSite(store, slug);
  if (!site) return null;
  const read = async (path: string) => {
    const file = await store.get<{ path: string; body: string }>(
      await fileKey(site.slug, site.version, path),
    );
    return file && file.path === path ? file : null;
  };
  const found = (path: string, body: string, status: 200 | 404 = 200): ServedFile => ({
    kind: "file",
    status,
    body,
    contentType: contentTypeOf(path),
  });

  const wanted = requestedFile(urlPath);
  if (wanted) {
    const file = await read(wanted);
    if (file) return found(wanted, file.body);
  }
  if (wanted && !hasExtension(wanted)) {
    const folder = await read(`${wanted}/index.html`);
    if (folder) return { kind: "redirect", location: encodeURI(`/${wanted}/`) };
  }
  if (!wanted || !hasExtension(wanted) || wanted.endsWith("/index.html")) {
    const index = await read("index.html");
    if (index) return found("index.html", index.body);
  }
  const custom = await read("404.html");
  if (custom) return found("404.html", custom.body, 404);
  return { kind: "missing" };
}
