// Where projects live, in the hackathons store (compare-and-swap writes):
//
//   projects/<id>          the project
//   projects-by/<account>  ids of the projects an account owns or is on
//   projects-gallery       a summary of every published project, so the
//                          gallery reads one document
//   events-by/<account>    ids of the events an account registered for

import type { DocStore } from "@/lib/records/doc-store.server";
import { PROJECT_ID, RuleError, pid } from "./model";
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
  await syncGallery(store, saved).catch((err) => console.error("projects: gallery:", err));
  return saved;
}

export async function deleteProject(store: DocStore, p: Project): Promise<void> {
  await store.update<Project | Tombstone>(key(p.id), () => ({ deletedAt: Date.now() }));
  for (const m of [p.owner, ...p.members]) {
    await store
      .update<Ids>(byKey(m), (cur) => ({ ids: (cur?.ids ?? []).filter((x) => x !== p.id) }))
      .catch(() => undefined);
  }
  await store
    .update<Gallery>(GALLERY, (cur) => {
      const items = { ...(cur?.items ?? {}) };
      delete items[p.id];
      return { items };
    })
    .catch(() => undefined);
}

async function syncGallery(store: DocStore, p: Project) {
  await store.update<Gallery>(GALLERY, (cur) => {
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
  });
}

export async function gallery(store: DocStore): Promise<ProjectSummary[]> {
  const g = await store.get<Gallery>(GALLERY);
  return Object.values(g?.items ?? {});
}

/** The projects an account owns or is on (drafts included). */
export async function projectsOf(store: DocStore, account: string): Promise<Project[]> {
  const ids = (await store.get<Ids>(byKey(account)))?.ids ?? [];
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
