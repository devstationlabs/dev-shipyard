// Where projects live, in the hackathons store (compare-and-swap writes):
//
//   projects/<id>          the project
//   projects-by/<account>  ids of the projects an account owns or is on
//   projects-gallery       a summary of every published project, so the
//                          gallery reads one document
//   events-by/<account>    ids of the events an account registered for
//
// The gallery document is derived from the projects, so it can drift (a write
// that failed after the project was saved). Reads repair it: each summary the
// gallery is about to show is checked against its project at most once per
// GALLERY_TTL_MS on this instance; one whose project is gone or no longer
// published is dropped (and taken out of the document), and one that is out
// of date is rewritten.

import { UNCHANGED, type DocStore } from "@/lib/records/doc-store.server";
import { PROJECT_ID, RuleError, pid } from "./model";
import { withRetry } from "./retry.server";
import {
  PROJECTS_PER_OWNER,
  projectSummary,
  type Project,
  type ProjectComment,
  type ProjectSummary,
} from "./projects";

const key = (id: string) => `projects/${id}`;
const byKey = (account: string) => `projects-by/${pid(account)}`;
const eventsByKey = (account: string) => `events-by/${pid(account)}`;
const GALLERY = "projects-gallery";
const GALLERY_MAX = 5000;

interface Ids {
  ids: string[];
}
interface Gallery {
  items: Record<string, ProjectSummary>;
}

/** A deleted project leaves a tombstone (the store cannot remove a key). */
interface Tombstone {
  deletedAt: number;
}
const live = (raw: Project | Tombstone | null): Project | null => (raw && "id" in raw ? raw : null);

/** Told after this instance changes or deletes a project (caches of what
 *  shows it, e.g. featured-builds.server.ts). */
type ProjectListener = (store: DocStore, p: Project) => void;
const listeners: ProjectListener[] = [];
export function onProjectChanged(fn: ProjectListener): void {
  listeners.push(fn);
}
function told(store: DocStore, ...projects: Array<Project | null>) {
  for (const p of projects) {
    if (!p) continue;
    for (const fn of listeners) {
      try {
        fn(store, p);
      } catch (err) {
        console.error("projects: listener:", err);
      }
    }
  }
}

export async function readProject(store: DocStore, id: string): Promise<Project | null> {
  if (!PROJECT_ID.test(id)) return null;
  return live(await store.get<Project | Tombstone>(key(id)));
}

/** Save a new project and list it under its owner. */
export async function insertProject(store: DocStore, p: Project): Promise<Project> {
  await store.update<Ids>(byKey(p.owner), (cur) => {
    const ids = cur?.ids ?? [];
    if (ids.length >= PROJECTS_PER_OWNER)
      throw new RuleError(409, `An account can have at most ${PROJECTS_PER_OWNER} projects.`);
    return { ids: [p.id, ...ids.filter((x) => x !== p.id)] };
  });
  const saved = await store.update<Project | Tombstone>(key(p.id), (cur) => {
    if (cur) throw new RuleError(409, "A project with that id already exists.");
    return p;
  });
  return saved as Project;
}

/** Change a project; the change may throw to refuse. Keeps the gallery and
 *  the team's lists in step. */
export async function changeProject(
  store: DocStore,
  id: string,
  change: (p: Project) => Project,
): Promise<Project> {
  if (!PROJECT_ID.test(id)) throw new RuleError(404, "No such project.");
  let before: Project | null = null;
  const saved = (await store.update<Project | Tombstone>(key(id), (raw) => {
    const cur = live(raw);
    if (!cur) throw new RuleError(404, "No such project.");
    before = cur;
    return change(cur);
  })) as Project;
  const was = before as Project | null;
  // Who lists it: added and removed teammates.
  const people = new Set([...(was?.members ?? []), ...saved.members]);
  for (const m of people) {
    const on = saved.members.includes(m);
    await store
      .update<Ids>(byKey(m), (cur) => {
        const ids = (cur?.ids ?? []).filter((x) => x !== id);
        return { ids: on ? [id, ...ids] : ids };
      })
      .catch(() => undefined);
  }
  told(store, was, saved);
  // Logged by withRetry; the gallery repairs itself when it next shows it.
  await syncGallery(store, saved).catch(() => undefined);
  return saved;
}

export async function deleteProject(store: DocStore, p: Project): Promise<void> {
  await store.update<Project | Tombstone>(key(p.id), () => ({ deletedAt: Date.now() }));
  for (const m of [p.owner, ...p.members]) {
    await store
      .update<Ids>(byKey(m), (cur) => ({ ids: (cur?.ids ?? []).filter((x) => x !== p.id) }))
      .catch(() => undefined);
  }
  told(store, p);
  // Logged by withRetry; the gallery drops it when it next shows it.
  await dropFromGallery(store, p.id).catch(() => undefined);
}

// --- the gallery ------------------------------------------------------------------

export const GALLERY_TTL_MS = 30_000;
const galleryCache = new WeakMap<DocStore, { at: number; items: ProjectSummary[] }>();
/** When each summary was last checked against its project, on this instance. */
const checkedAt = new WeakMap<DocStore, Map<string, number>>();

function forgetGallery(store: DocStore, id?: string) {
  galleryCache.delete(store);
  if (id) checkedAt.get(store)?.delete(id);
}

async function dropFromGallery(store: DocStore, id: string) {
  forgetGallery(store, id);
  await withRetry(`gallery: removing ${id}`, () =>
    store.updateIf<Gallery>(GALLERY, (cur) => {
      if (!cur?.items[id]) return UNCHANGED;
      const items = { ...cur.items };
      delete items[id];
      return { items };
    }),
  );
  forgetGallery(store, id);
}

async function syncGallery(store: DocStore, p: Project) {
  forgetGallery(store, p.id);
  await withRetry(`gallery: syncing ${p.id}`, () =>
    store.update<Gallery>(GALLERY, (cur) => {
      const items = { ...(cur?.items ?? {}) };
      if (p.published) items[p.id] = projectSummary(p);
      else delete items[p.id];
      const ids = Object.keys(items);
      if (ids.length > GALLERY_MAX) {
        // Keep the most recently updated.
        ids
          .sort((a, b) => items[a].updatedAt - items[b].updatedAt)
          .slice(0, ids.length - GALLERY_MAX)
          .forEach((x) => delete items[x]);
      }
      return { items };
    }),
  );
  forgetGallery(store, p.id);
}

/** Every summary in the gallery document, as stored (unchecked: see
 *  checkGallery). Kept on this instance for GALLERY_TTL_MS; this instance's
 *  own changes drop it. */
export async function gallery(store: DocStore, now = Date.now()): Promise<ProjectSummary[]> {
  const hit = galleryCache.get(store);
  if (hit && now >= hit.at && now - hit.at < GALLERY_TTL_MS) return hit.items;
  const g = await store.get<Gallery>(GALLERY);
  const items = Object.values(g?.items ?? {});
  galleryCache.set(store, { at: now, items });
  return items;
}

/** Whether two summaries say the same. */
const sameSummary = (a: ProjectSummary, b: ProjectSummary) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * The summaries among `items` that may show, checked against their projects
 * (each at most once per GALLERY_TTL_MS on this instance): one whose project
 * is gone or unpublished is left out and taken out of the gallery document;
 * one that is out of date is answered fresh and rewritten.
 */
export async function checkGallery(
  store: DocStore,
  items: ProjectSummary[],
  now = Date.now(),
): Promise<ProjectSummary[]> {
  let marks = checkedAt.get(store);
  if (!marks) checkedAt.set(store, (marks = new Map()));
  const seen = marks;
  const out = await Promise.all(
    items.map(async (s): Promise<ProjectSummary | null> => {
      const at = seen.get(s.id);
      if (at !== undefined && now >= at && now - at < GALLERY_TTL_MS) return s;
      const p = await readProject(store, s.id);
      if (!p || !p.published) {
        console.error(`projects: the gallery listed ${s.id}, which is ${p ? "a draft" : "gone"}`);
        await dropFromGallery(store, s.id).catch(() => undefined);
        return null;
      }
      const fresh = projectSummary(p);
      if (!sameSummary(fresh, s)) {
        console.error(`projects: the gallery's summary of ${s.id} was out of date; repairing`);
        await syncGallery(store, p).catch(() => undefined);
      }
      seen.set(s.id, now);
      return fresh;
    }),
  );
  return out.filter((s): s is ProjectSummary => !!s);
}

/** The ids of the projects an account owns or is on (no project is read). */
export async function projectIdsOf(store: DocStore, account: string): Promise<string[]> {
  return (await store.get<Ids>(byKey(account)))?.ids ?? [];
}

/** The projects an account owns or is on (drafts included). */
export async function projectsOf(store: DocStore, account: string): Promise<Project[]> {
  const ids = await projectIdsOf(store, account);
  const list = await Promise.all(ids.map((id) => readProject(store, id)));
  return list.filter((p): p is Project => !!p);
}

/** Projects an account was invited to and has not answered. Read from the
 *  inviter's side when the invitation is made (see noteInvites). */
const invitesKey = (account: string) => `projects-invites/${pid(account)}`;

export async function noteInvites(store: DocStore, p: Project, previous: string[]) {
  const added = p.invited.filter((m) => !previous.includes(m));
  const removed = previous.filter((m) => !p.invited.includes(m));
  for (const m of added)
    await store
      .update<Ids>(invitesKey(m), (cur) => ({
        ids: [p.id, ...(cur?.ids ?? []).filter((x) => x !== p.id)].slice(0, 100),
      }))
      .catch(() => undefined);
  for (const m of removed)
    await store
      .update<Ids>(invitesKey(m), (cur) => ({ ids: (cur?.ids ?? []).filter((x) => x !== p.id) }))
      .catch(() => undefined);
}

export async function invitesOf(store: DocStore, account: string): Promise<Project[]> {
  const me = pid(account);
  const ids = (await store.get<Ids>(invitesKey(me)))?.ids ?? [];
  const list = await Promise.all(ids.map((id) => readProject(store, id)));
  return list.filter((p): p is Project => !!p && p.invited.includes(me) && !p.members.includes(me));
}

export async function dropInvite(store: DocStore, account: string, id: string) {
  await store
    .update<Ids>(invitesKey(account), (cur) => ({ ids: (cur?.ids ?? []).filter((x) => x !== id) }))
    .catch(() => undefined);
}

// --- the events an account takes part in --------------------------------------------

/** The events list also remembers when the account first joined each (its
 *  notifications show an event's updates from then on). */
interface EventIds extends Ids {
  at?: Record<string, number>;
}

export async function noteEvent(
  store: DocStore,
  account: string,
  eventId: string,
  now = Date.now(),
) {
  await store
    .update<EventIds>(eventsByKey(account), (cur) => {
      const ids = [eventId, ...(cur?.ids ?? []).filter((x) => x !== eventId)].slice(0, 500);
      const at: Record<string, number> = {};
      for (const id of ids) {
        const t = id === eventId ? (cur?.at?.[id] ?? now) : cur?.at?.[id];
        if (t) at[id] = t;
      }
      return { ids, at };
    })
    .catch(() => undefined);
}

export async function eventsOf(store: DocStore, account: string): Promise<string[]> {
  return (await store.get<Ids>(eventsByKey(account)))?.ids ?? [];
}

/** The events an account joined, most recent first, with when it joined each
 *  (unknown for joins recorded before that was kept). */
export async function eventsJoined(
  store: DocStore,
  account: string,
): Promise<Array<{ id: string; at?: number }>> {
  const doc = await store.get<EventIds>(eventsByKey(account));
  return (doc?.ids ?? []).map((id) => ({ id, ...(doc?.at?.[id] ? { at: doc.at[id] } : {}) }));
}

// --- comments ---------------------------------------------------------------------

const commentsKey = (id: string) => `projects/${id}/comments`;

interface Comments {
  items: ProjectComment[];
}

export async function readComments(store: DocStore, id: string): Promise<ProjectComment[]> {
  if (!PROJECT_ID.test(id)) return [];
  return (await store.get<Comments>(commentsKey(id)))?.items ?? [];
}

export async function changeComments(
  store: DocStore,
  id: string,
  change: (items: ProjectComment[]) => ProjectComment[],
): Promise<ProjectComment[]> {
  if (!PROJECT_ID.test(id)) throw new RuleError(404, "No such project.");
  const saved = await store.update<Comments>(commentsKey(id), (cur) => ({
    items: change(cur?.items ?? []),
  }));
  return saved.items;
}
