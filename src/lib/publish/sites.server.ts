// Where published apps live: the console's own store (Netlify Blobs in
// production, a folder elsewhere). Replaces the runner's disk.
//
//   site/<slug>                      the manifest: owner, sizes, live version
//   file/<slug>/<version>/<sha256>   one file of one version: { path, body }
//   owner/<wallet>                   the slugs a wallet has published
//
// A publish writes every file under a new version, then switches the manifest
// to it in one compare-and-swap, so a publish that fails halfway never leaves
// a half-replaced site being served. Only the wallet in the manifest may
// replace or remove a site.

import { docStore, type DocStore } from "@/lib/records/doc-store.server";
import {
  MAX_PUBLISH_BYTES,
  MAX_PUBLISH_FILES,
  cleanPath,
  contentTypeOf,
  judgeSlug,
  normaliseSlug,
  requestedFile,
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
const fileKey = async (slug: string, version: string, path: string) =>
  `file/${slug}/${version}/${await sha256(path)}`;
const randomHex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const ownerKey = (wallet: string) => `owner/${wallet.toLowerCase()}`;

/** A removed site leaves this behind (the store cannot delete keys). */
interface Removed {
  removedAt: number;
  owner: string;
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
  const files: Array<[string, string]> = [];
  for (const [path, body] of entries) {
    const clean = cleanPath(path);
    if (!clean) return { ok: false, message: `Refusing to write outside the site: ${path}` };
    files.push([clean, body]);
  }
  if (!files.some(([p]) => p === "index.html" || p.endsWith("/index.html")))
    return { ok: false, message: "A published app needs an index.html." };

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
  for (const [path, body] of files) {
    await store.update(await fileKey(slug, version, path), () => ({ path, body }));
  }
  // Then the switch, refused if someone else claimed the name meanwhile.
  try {
    await store.update<SiteDoc>(siteKey(slug), (cur) => {
      const was = live(cur);
      if (was && was.owner.toLowerCase() !== input.owner.toLowerCase()) throw new Taken();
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
    if (err instanceof Taken)
      return { ok: false, message: "That name was just taken by another wallet." };
    throw err;
  }
  await store.update<{ slugs: string[] }>(ownerKey(input.owner), (cur) => ({
    slugs: [slug!, ...(cur?.slugs ?? []).filter((s) => s !== slug)].slice(0, 500),
  }));
  return { ok: true, slug, url: `https://${slug}.${domain}`, renamedFrom };
}

export async function unpublishSite(
  store: DocStore,
  slug: string,
  owner: string,
): Promise<boolean> {
  const clean = normaliseSlug(slug);
  if (!clean) return false;
  let removed = false;
  await store.update<SiteDoc>(siteKey(clean), (cur) => {
    const was = live(cur);
    if (!was || was.owner.toLowerCase() !== owner.toLowerCase()) return cur as SiteDoc;
    removed = true;
    return { removedAt: Date.now(), owner: was.owner };
  });
  if (removed)
    await store.update<{ slugs: string[] }>(ownerKey(owner), (cur) => ({
      slugs: (cur?.slugs ?? []).filter((s) => s !== clean),
    }));
  return removed;
}

export async function sitesFor(store: DocStore, owner: string): Promise<SiteManifest[]> {
  const slugs = (await store.get<{ slugs: string[] }>(ownerKey(owner)))?.slugs ?? [];
  const sites = await Promise.all(slugs.map((s) => readSite(store, s)));
  return sites
    .filter((m): m is SiteManifest => !!m && m.owner.toLowerCase() === owner.toLowerCase())
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export interface ServedFile {
  body: string;
  contentType: string;
}

/** One request against a published site. A path the app does not have is
 *  answered with its index.html, so single-page apps can route themselves. */
export async function serveSiteFile(
  store: DocStore,
  slug: string,
  urlPath: string,
): Promise<ServedFile | null> {
  const site = await readSite(store, slug);
  if (!site) return null;
  const wanted = requestedFile(urlPath);
  const read = async (path: string) =>
    store.get<{ path: string; body: string }>(await fileKey(site.slug, site.version, path));
  let path = wanted;
  let file = path ? await read(path) : null;
  if (!file || file.path !== path) {
    path = "index.html";
    file = await read(path);
  }
  if (!file || !path) return null;
  return { body: file.body, contentType: contentTypeOf(path) };
}
