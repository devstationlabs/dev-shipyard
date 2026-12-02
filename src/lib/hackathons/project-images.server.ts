// Screenshots uploaded for projects, and standing teams' logos (uploaded with
// no project; routes/api.project-images.ts serves them). Each image is a
// small JSON record in the "project-images" store:
//
//   <id>.json   { type, data (base64), by, project, at }
//               or, once deleted, a tombstone { deletedAt, by, project }:
//               the store has no delete, so the bytes are overwritten
//
// and the hackathons store keeps who uploaded what ("who uploaded what"
// below), so an account's uploads can be listed, counted against its quota,
// and found again when it is deleted.
//
// Who may delete an image: whoever uploaded it, or anyone on the team of the
// project it was uploaded for.

import { join } from "node:path";
import { UNCHANGED, type DocStore } from "@/lib/records/doc-store.server";
import { namedStore } from "@/lib/marketplace/listing-storage.server";
import { RuleError, pid } from "./model";
import { UPLOADED_IMAGE, type ImageType, type Project } from "./projects";
import { readProject } from "./projects.server";
import { withRetry } from "./retry.server";
import { hackathonStore } from "./store.server";

export const IMAGE_ID = /^img-[a-z0-9]{16,40}$/;

export interface StoredImage {
  type: ImageType;
  data: string;
  by: string;
  project: string;
  at: number;
  /** Bytes (absent on images uploaded before it was kept). */
  size?: number;
}

/** An image's size in bytes, from its record. */
export const sizeOf = (img: Pick<StoredImage, "data" | "size">) =>
  img.size ?? Math.floor((img.data.length * 3) / 4);

interface ImageTombstone {
  deletedAt: number;
  by: string;
  project: string;
}

export function imageStore() {
  // Tests and local runs keep images beside their other records.
  const records = process.env.DEVSTATION_RECORDS_DIR;
  if (records && !process.env.PROJECT_IMAGES_DIR)
    process.env.PROJECT_IMAGES_DIR = join(records, "project-images");
  return namedStore("project-images", "PROJECT_IMAGES_DIR", "project-images");
}

/** The image id in an uploaded image's address, or null for anything else
 *  (an https link to elsewhere). */
export function imageIdOf(url: string): string | null {
  if (!UPLOADED_IMAGE.test(url)) return null;
  const id = url.slice(url.indexOf("id=") + 3);
  return IMAGE_ID.test(id) ? id : null;
}

/** A live image, or null when there is none or it was deleted. */
export async function readImage(id: string): Promise<StoredImage | null> {
  if (!IMAGE_ID.test(id)) return null;
  const store = await imageStore();
  const raw = store ? await store.read(`${id}.json`) : null;
  if (!raw) return null;
  const img = JSON.parse(raw) as StoredImage | ImageTombstone;
  return "data" in img && typeof img.data === "string" ? img : null;
}

export async function saveImage(id: string, img: StoredImage): Promise<void> {
  const store = await imageStore();
  if (!store) throw new Error("Images are not available on this deployment.");
  await store.write(`${id}.json`, JSON.stringify(img));
}

/** Replace an image with a tombstone: its bytes are gone and it serves 404.
 *  It comes off its uploader's index, giving back its share of their quota. */
export async function tombstoneImage(id: string, img: StoredImage, now: number): Promise<void> {
  const store = await imageStore();
  if (!store) throw new Error("Images are not available on this deployment.");
  const tomb: ImageTombstone = { deletedAt: now, by: img.by, project: img.project };
  await store.write(`${id}.json`, JSON.stringify(tomb));
  const hack = await hackathonStore();
  if (hack)
    await forgetUpload(hack, img.by, id).catch((err) =>
      console.error("project-images: deleted, but not taken off the index:", id, err),
    );
}

/** Whether `actor` may delete `img`: its uploader, or someone on the team of
 *  the project it was uploaded for (`project`, already read; null when the
 *  image names none or that project is gone). */
export function mayDeleteImage(
  img: Pick<StoredImage, "by" | "project">,
  actor: string,
  project: Pick<Project, "id" | "owner" | "members"> | null,
): boolean {
  const me = pid(actor);
  if (img.by === me) return true;
  return (
    !!project &&
    !!img.project &&
    project.id === img.project &&
    (project.owner === me || project.members.includes(me))
  );
}

// --- who uploaded what ----------------------------------------------------------------
//
// Every upload is indexed under its uploader before its bytes are saved (an
// upload that cannot be indexed fails), so deleting the account, or the
// person on their account page, finds every one. The index has no cap: the
// head document holds the newest UPLOADS_PAGE uploads and the account's
// totals, and when it fills they move to a page of their own:
//
//   images-by/<account>       { items, pages, count, bytes }   newest last
//   images-by/<account>/<n>   { items }   older uploads, page n (0 is oldest)
//
// `count` and `bytes` are the account's live uploads, checked against the
// quota in the same compare-and-swap that indexes a new one, and given back
// when an image is deleted. Older stores kept { ids } (newest first, at most
// 500) in the head document; it is read as items of unknown size.

export const UPLOADS_PAGE = 100;
/** Per account: at most this many live uploads, and this many bytes. */
export const UPLOADS_MAX = 300;
export const UPLOAD_BYTES_MAX = 200 * 1024 * 1024;

export interface UploadItem {
  id: string;
  at: number;
  size: number;
  /** The project it was uploaded for, "" for none. */
  project: string;
}

interface UploadHead {
  items: UploadItem[];
  /** How many full pages there are (images-by/<account>/0 … pages-1). */
  pages: number;
  count: number;
  bytes: number;
}
interface LegacyHead {
  ids?: string[];
}

const byKey = (account: string) => `images-by/${pid(account)}`;
const pageKey = (account: string, n: number) => `images-by/${pid(account)}/${n}`;

function headOf(raw: (Partial<UploadHead> & LegacyHead) | null): UploadHead {
  if (raw?.items) {
    return {
      items: raw.items,
      pages: raw.pages ?? 0,
      count: raw.count ?? raw.items.length,
      bytes: raw.bytes ?? 0,
    };
  }
  const ids = [...(raw?.ids ?? [])].reverse();
  return {
    items: ids.map((id) => ({ id, at: 0, size: 0, project: "" })),
    pages: 0,
    count: ids.length,
    bytes: 0,
  };
}

const MB = 1024 * 1024;

/**
 * Index an upload under `account`, refused (RuleError 409) when it would take
 * the account over UPLOADS_MAX images or UPLOAD_BYTES_MAX bytes. Call before
 * saving the image; give it back with forgetUpload if the save fails.
 */
export async function noteUpload(store: DocStore, account: string, item: UploadItem) {
  const key = byKey(account);
  for (let round = 0; round < 5; round++) {
    let full: UploadHead | null = null;
    await withRetry(`uploads: indexing ${item.id}`, () =>
      store.updateIf<Partial<UploadHead> & LegacyHead>(key, (cur) => {
        full = null;
        const head = headOf(cur);
        if (head.items.some((x) => x.id === item.id)) return UNCHANGED;
        if (head.count >= UPLOADS_MAX)
          throw new RuleError(
            409,
            `An account keeps at most ${UPLOADS_MAX} uploaded images. Delete some under Account, Your uploads.`,
          );
        if (head.bytes + item.size > UPLOAD_BYTES_MAX)
          throw new RuleError(
            409,
            `An account keeps at most ${UPLOAD_BYTES_MAX / MB} MB of uploaded images. Delete some under Account, Your uploads.`,
          );
        if (head.items.length >= UPLOADS_PAGE) {
          full = head;
          return UNCHANGED;
        }
        return {
          ...head,
          items: [...head.items, item],
          count: head.count + 1,
          bytes: head.bytes + item.size,
        };
      }),
    );
    const was = full as UploadHead | null;
    if (!was) return;
    // The head is full: its uploads become page `pages` (written once: every
    // writer that saw this full head writes the same page), then the head
    // starts again empty.
    await withRetry(`uploads: page ${was.pages}`, () =>
      store.updateIf<{ items: UploadItem[] }>(pageKey(account, was.pages), (cur) =>
        cur ? UNCHANGED : { items: was.items },
      ),
    );
    await withRetry(`uploads: new page`, () =>
      store.updateIf<Partial<UploadHead> & LegacyHead>(key, (cur) => {
        const head = headOf(cur);
        if (head.pages !== was.pages || head.items.length < UPLOADS_PAGE) return UNCHANGED;
        return { ...head, items: [], pages: head.pages + 1 };
      }),
    );
  }
  throw new Error(`Could not index upload ${item.id}`);
}

/**
 * Take an upload off its uploader's index and give back its share of the
 * quota. Returns whether it was there. For a deleted image, and for an upload
 * whose bytes could not be saved.
 */
export async function forgetUpload(store: DocStore, account: string, id: string): Promise<boolean> {
  const key = byKey(account);
  let gone: UploadItem | null = null;
  await withRetry(`uploads: forgetting ${id}`, () =>
    store.updateIf<Partial<UploadHead> & LegacyHead>(key, (cur) => {
      gone = null;
      const head = headOf(cur);
      const item = head.items.find((x) => x.id === id);
      if (!item) return UNCHANGED;
      gone = item;
      return {
        ...head,
        items: head.items.filter((x) => x.id !== id),
        count: Math.max(0, head.count - 1),
        bytes: Math.max(0, head.bytes - item.size),
      };
    }),
  );
  if (gone) return true;
  const head = headOf(await store.get(key));
  for (let n = head.pages - 1; n >= 0; n--) {
    let found: UploadItem | null = null;
    await withRetry(`uploads: forgetting ${id}`, () =>
      store.updateIf<{ items: UploadItem[] }>(pageKey(account, n), (cur) => {
        found = cur?.items.find((x) => x.id === id) ?? null;
        return found ? { items: cur!.items.filter((x) => x.id !== id) } : UNCHANGED;
      }),
    );
    const item = found as UploadItem | null;
    if (!item) continue;
    await withRetry(`uploads: quota`, () =>
      store.update<Partial<UploadHead> & LegacyHead>(key, (cur) => {
        const h = headOf(cur);
        return {
          ...h,
          count: Math.max(0, h.count - 1),
          bytes: Math.max(0, h.bytes - item.size),
        };
      }),
    );
    return true;
  }
  return false;
}

/** Every upload of an account, newest first (pages included). */
export async function uploadItemsOf(store: DocStore, account: string): Promise<UploadItem[]> {
  const head = headOf(await store.get(byKey(account)));
  const pages = await Promise.all(
    Array.from({ length: head.pages }, (_, n) =>
      store.get<{ items: UploadItem[] }>(pageKey(account, n)),
    ),
  );
  return [...pages.flatMap((p) => p?.items ?? []), ...head.items].reverse();
}

export async function uploadsOf(store: DocStore, account: string): Promise<string[]> {
  return (await uploadItemsOf(store, account)).map((x) => x.id);
}

/** An account's uploads, newest first, `limit` from `offset`, with its totals
 *  against the quota. */
export async function listUploads(
  store: DocStore,
  account: string,
  offset: number,
  limit: number,
): Promise<{ items: UploadItem[]; next: number | null; count: number; bytes: number }> {
  const head = headOf(await store.get(byKey(account)));
  const all = await uploadItemsOf(store, account);
  const items = all.slice(offset, offset + limit);
  return {
    items,
    next: offset + limit < all.length ? offset + limit : null,
    count: head.count,
    bytes: head.bytes,
  };
}

/** Empty an account's index (its uploads are deleted). The page counter
 *  stays, so a page written later never meets an old one. */
export async function forgetUploads(store: DocStore, account: string): Promise<void> {
  const head = headOf(await store.get(byKey(account)));
  for (let n = 0; n < head.pages; n++)
    await store.updateIf<{ items: UploadItem[] }>(pageKey(account, n), (cur) =>
      cur?.items.length ? { items: [] } : UNCHANGED,
    );
  await store.update<Partial<UploadHead> & LegacyHead>(byKey(account), (cur) => ({
    items: [],
    pages: headOf(cur).pages,
    count: 0,
    bytes: 0,
  }));
}

/**
 * Delete the uploaded images among `urls` that belong to project `p` (uploaded
 * for it, or uploaded while it was being created) and that `actor` may
 * delete. For a project being deleted, and for screenshots taken off a
 * project (screenshots, and images in its description). An image uploaded for
 * another project, or by someone else for no project, is left alone: its
 * address may be used elsewhere; so is any in `keep` (addresses still used:
 * see urlsInUse). Best-effort: returns the ids deleted.
 */
export async function deleteProjectImages(
  p: Project,
  urls: string[],
  actor: string,
  now: number,
  keep: Set<string> = new Set(),
): Promise<string[]> {
  const done: string[] = [];
  for (const url of new Set(urls)) {
    const id = imageIdOf(url);
    if (!id || keep.has(url)) continue;
    try {
      const img = await readImage(id);
      if (!img || (img.project && img.project !== p.id)) continue;
      const project = img.project ? p : null;
      if (!mayDeleteImage(img, actor, project)) continue;
      await tombstoneImage(id, img, now);
      done.push(id);
    } catch (err) {
      console.error("project-images: could not delete", id, err);
    }
  }
  return done;
}

/**
 * Delete a standing team's logo (teams.ts) that was replaced, removed or went
 * with its team: only an uploaded image that names no project (logos are
 * uploaded before a team may exist, and are not a project's) and only for
 * whoever uploaded it. Anything else is left alone, since its address may be
 * used elsewhere. Best-effort: never throws; true when it was deleted.
 */
export async function deleteTeamLogo(url: string, actor: string, now: number): Promise<boolean> {
  const id = imageIdOf(url);
  if (!id) return false;
  try {
    const img = await readImage(id);
    if (!img || img.project || !mayDeleteImage(img, actor, null)) return false;
    await tombstoneImage(id, img, now);
    return true;
  } catch (err) {
    console.error("project-images: could not delete logo", id, err);
    return false;
  }
}

/** Read the project an image was uploaded for, if it still exists. */
export async function projectOfImage(
  hackStore: DocStore | null,
  img: Pick<StoredImage, "project">,
): Promise<Project | null> {
  if (!img.project || !hackStore) return null;
  return readProject(hackStore, img.project);
}
