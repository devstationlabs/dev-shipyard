// Screenshots uploaded for projects, and standing teams' logos (uploaded with
// no project; routes/api.project-images.ts serves them). Each image is a
// small JSON record in the "project-images" store:
//
//   <id>.json   { type, data (base64), by, project, at }
//               or, once deleted, a tombstone { deletedAt, by, project }:
//               the store has no delete, so the bytes are overwritten
//
// and the hackathons store keeps who uploaded what, so an account's uploads
// can be found again when it is deleted:
//
//   images-by/<account>   { ids }  newest first
//
// Who may delete an image: whoever uploaded it, or anyone on the team of the
// project it was uploaded for.

import { join } from "node:path";
import type { DocStore } from "@/lib/records/doc-store.server";
import { namedStore } from "@/lib/marketplace/listing-storage.server";
import { pid } from "./model";
import { UPLOADED_IMAGE, type ImageType, type Project } from "./projects";
import { readProject } from "./projects.server";

export const IMAGE_ID = /^img-[a-z0-9]{16,40}$/;
const IMAGES_BY_MAX = 500;

export interface StoredImage {
  type: ImageType;
  data: string;
  by: string;
  project: string;
  at: number;
}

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

/** Replace an image with a tombstone: its bytes are gone and it serves 404. */
export async function tombstoneImage(id: string, img: StoredImage, now: number): Promise<void> {
  const store = await imageStore();
  if (!store) throw new Error("Images are not available on this deployment.");
  const tomb: ImageTombstone = { deletedAt: now, by: img.by, project: img.project };
  await store.write(`${id}.json`, JSON.stringify(tomb));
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

const byKey = (account: string) => `images-by/${pid(account)}`;

export async function noteUpload(store: DocStore, account: string, id: string): Promise<void> {
  await store.update<{ ids: string[] }>(byKey(account), (cur) => ({
    ids: [id, ...(cur?.ids ?? []).filter((x) => x !== id)].slice(0, IMAGES_BY_MAX),
  }));
}

export async function uploadsOf(store: DocStore, account: string): Promise<string[]> {
  return (await store.get<{ ids: string[] }>(byKey(account)))?.ids ?? [];
}

export async function forgetUploads(store: DocStore, account: string): Promise<void> {
  await store.update<{ ids: string[] }>(byKey(account), () => ({ ids: [] }));
}

/**
 * Delete the uploaded images among `urls` that belong to project `p` (uploaded
 * for it, or uploaded while it was being created) and that `actor` may
 * delete. For a project being deleted, and for screenshots taken off a
 * project. An image uploaded for another project, or by someone else for no
 * project, is left alone: its address may be used elsewhere. Best-effort:
 * returns the ids deleted.
 */
export async function deleteProjectImages(
  p: Project,
  urls: string[],
  actor: string,
  now: number,
): Promise<string[]> {
  const done: string[] = [];
  for (const url of new Set(urls)) {
    const id = imageIdOf(url);
    if (!id) continue;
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
