// Where a featured hackathon's builds live, in the hackathons store
// (compare-and-swap writes):
//
//   featured/<event id>/builds     the projects added, by project id
//   featured/<event id>/settings   { buildsPublic } (missing means private)
//
// The project also records the event in its own `submissions`, so its page
// lists it. A removed build is deleted from the index; a deleted project
// leaves its tombstone (projects.server.ts) and is skipped when read.
//
// Reading every build means reading every attached project, so the full list
// is kept per event on each instance for a short while (BUILDS_TTL_MS). It is
// dropped at once when this instance adds, removes or reviews a build, changes
// who sees them, or changes one of the projects; other instances catch up
// within the TTL.

import type { DocStore } from "@/lib/records/doc-store.server";
import type { FeaturedHackathon } from "./featured";
import {
  FEATURED_BUILDS_MAX,
  buildOf,
  type BuildPayout,
  type FeaturedBuild,
  type FeaturedBuildLink,
  type FeaturedBuildSettings,
} from "./featured-builds";
import { RuleError, type BuildStatus } from "./model";
import type { Project } from "./projects";
import { onProjectChanged, projectIdsOf, readProject } from "./projects.server";

const buildsKey = (eventId: string) => `featured/${eventId}/builds`;
const settingsKey = (eventId: string) => `featured/${eventId}/settings`;

interface BuildIndex {
  items: Record<string, FeaturedBuildLink>;
}

export type BuildRow = { build: FeaturedBuild; project: Project };

export const BUILDS_TTL_MS = 30_000;
const cache = new WeakMap<DocStore, Map<string, { at: number; rows: BuildRow[] }>>();

/** Forget this instance's copy of an event's builds. */
export function invalidateBuilds(store: DocStore, eventId: string): void {
  cache.get(store)?.delete(eventId);
}

// A project's card changes with the project (title, screenshots, published).
onProjectChanged((store, p) => {
  for (const s of p.submissions) invalidateBuilds(store, s.eventId);
});

export async function readBuildSettings(
  store: DocStore,
  eventId: string,
): Promise<FeaturedBuildSettings> {
  const s = await store.get<FeaturedBuildSettings>(settingsKey(eventId));
  return { ...s, buildsPublic: s?.buildsPublic === true };
}

export async function setBuildsPublic(
  store: DocStore,
  eventId: string,
  buildsPublic: boolean,
  by: string,
  now: number,
): Promise<FeaturedBuildSettings> {
  const saved = await store.update<FeaturedBuildSettings>(settingsKey(eventId), () => ({
    buildsPublic,
    by,
    at: now,
  }));
  invalidateBuilds(store, eventId);
  return saved;
}

export async function addBuild(store: DocStore, eventId: string, link: FeaturedBuildLink) {
  await store.update<BuildIndex>(buildsKey(eventId), (cur) => {
    const items = { ...(cur?.items ?? {}) };
    if (!items[link.projectId] && Object.keys(items).length >= FEATURED_BUILDS_MAX)
      throw new RuleError(409, "This hackathon has as many builds as it can hold.");
    const was = items[link.projectId];
    // Adding again keeps when it was first added, and its status; a payout
    // QIE ID given again replaces the old one.
    items[link.projectId] = was
      ? { ...was, by: link.by, ...(link.payout ? { payout: link.payout } : {}) }
      : link;
    return { items };
  });
  invalidateBuilds(store, eventId);
}

export async function removeBuild(store: DocStore, eventId: string, projectId: string) {
  await store.update<BuildIndex>(buildsKey(eventId), (cur) => {
    const items = { ...(cur?.items ?? {}) };
    delete items[projectId];
    return { items };
  });
  invalidateBuilds(store, eventId);
}

/** Set where a build's prize is paid (a QIE ID already checked with QIE). */
export async function setBuildPayout(
  store: DocStore,
  eventId: string,
  projectId: string,
  payout: BuildPayout,
) {
  await store.update<BuildIndex>(buildsKey(eventId), (cur) => {
    const items = { ...(cur?.items ?? {}) };
    const was = items[projectId];
    if (!was) throw new RuleError(404, "That project is not in the builds.");
    items[projectId] = { ...was, payout };
    return { items };
  });
  invalidateBuilds(store, eventId);
}

/** One build's link, or null when the project was not added. */
export async function readBuildLink(
  store: DocStore,
  eventId: string,
  projectId: string,
): Promise<FeaturedBuildLink | null> {
  return (await store.get<BuildIndex>(buildsKey(eventId)))?.items[projectId] ?? null;
}

/** Admins set a build's status (SUBMITTED clears it). */
export async function setBuildStatus(
  store: DocStore,
  eventId: string,
  projectId: string,
  status: BuildStatus,
) {
  await store.update<BuildIndex>(buildsKey(eventId), (cur) => {
    const items = { ...(cur?.items ?? {}) };
    const was = items[projectId];
    if (!was) throw new RuleError(404, "That project is not in the builds.");
    const next: FeaturedBuildLink = { ...was };
    if (status === "submitted") delete next.status;
    else next.status = status;
    items[projectId] = next;
    return { items };
  });
  invalidateBuilds(store, eventId);
}

/** The links in an event's builds index (no project is read). */
export async function readBuildLinks(
  store: DocStore,
  eventId: string,
): Promise<FeaturedBuildLink[]> {
  return Object.values((await store.get<BuildIndex>(buildsKey(eventId)))?.items ?? {});
}

/** A project's build in a featured event: its status, or null when it was
 *  not added. */
export async function buildStatusOf(
  store: DocStore,
  eventId: string,
  projectId: string,
): Promise<BuildStatus | null> {
  const link = (await store.get<BuildIndex>(buildsKey(eventId)))?.items[projectId];
  return link ? (link.status ?? "submitted") : null;
}

async function rowsOf(
  store: DocStore,
  h: FeaturedHackathon,
  links: FeaturedBuildLink[],
): Promise<BuildRow[]> {
  const out: BuildRow[] = [];
  // A few at a time: an event can hold FEATURED_BUILDS_MAX builds.
  for (let i = 0; i < links.length; i += 25) {
    const read = await Promise.all(
      links.slice(i, i + 25).map(async (link) => {
        const project = await readProject(store, link.projectId);
        const build = project ? buildOf(h, project, link) : null;
        return project && build ? { build, project } : null;
      }),
    );
    for (const r of read) if (r) out.push(r);
  }
  return out;
}

/** Every build that may show: live, published projects only. */
export async function readBuilds(
  store: DocStore,
  h: FeaturedHackathon,
  now = Date.now(),
): Promise<BuildRow[]> {
  let byEvent = cache.get(store);
  const hit = byEvent?.get(h.id);
  if (hit && now >= hit.at && now - hit.at < BUILDS_TTL_MS) return hit.rows;
  const rows = await rowsOf(store, h, await readBuildLinks(store, h.id));
  if (!byEvent) cache.set(store, (byEvent = new Map()));
  byEvent.set(h.id, { at: now, rows });
  return rows;
}

/** Only the builds of projects `account` is on: what someone who is not an
 *  admin can see while the builds are private. Reads their projects only. */
export async function readBuildsOf(
  store: DocStore,
  h: FeaturedHackathon,
  account: string,
): Promise<BuildRow[]> {
  const theirs = new Set(await projectIdsOf(store, account));
  if (!theirs.size) return [];
  const links = (await readBuildLinks(store, h.id)).filter((l) => theirs.has(l.projectId));
  return rowsOf(store, h, links);
}
