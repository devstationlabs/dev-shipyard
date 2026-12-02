// Where a featured hackathon's builds live, in the hackathons store
// (compare-and-swap writes):
//
//   featured/<event id>/builds     the projects added, by project id
//   featured/<event id>/settings   { buildsPublic } (missing means private)
//
// The project also records the event in its own `submissions`, so its page
// lists it. A removed build is deleted from the index; a deleted project
// leaves its tombstone (projects.server.ts) and is skipped when read.

import type { DocStore } from "@/lib/records/doc-store.server";
import type { FeaturedHackathon } from "./featured";
import {
  FEATURED_BUILDS_MAX,
  buildOf,
  type FeaturedBuild,
  type FeaturedBuildLink,
  type FeaturedBuildSettings,
} from "./featured-builds";
import { RuleError, type BuildStatus } from "./model";
import type { Project } from "./projects";
import { readProject } from "./projects.server";

const buildsKey = (eventId: string) => `featured/${eventId}/builds`;
const settingsKey = (eventId: string) => `featured/${eventId}/settings`;

interface BuildIndex {
  items: Record<string, FeaturedBuildLink>;
}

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
  return store.update<FeaturedBuildSettings>(settingsKey(eventId), () => ({
    buildsPublic,
    by,
    at: now,
  }));
}

export async function addBuild(store: DocStore, eventId: string, link: FeaturedBuildLink) {
  await store.update<BuildIndex>(buildsKey(eventId), (cur) => {
    const items = { ...(cur?.items ?? {}) };
    if (!items[link.projectId] && Object.keys(items).length >= FEATURED_BUILDS_MAX)
      throw new RuleError(409, "This hackathon has as many builds as it can hold.");
    const was = items[link.projectId];
    // Adding again keeps when it was first added, and its status.
    items[link.projectId] = was ? { ...was, by: link.by } : link;
    return { items };
  });
}

export async function removeBuild(store: DocStore, eventId: string, projectId: string) {
  await store.update<BuildIndex>(buildsKey(eventId), (cur) => {
    const items = { ...(cur?.items ?? {}) };
    delete items[projectId];
    return { items };
  });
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

/** Every build that may show: live, published projects only. */
export async function readBuilds(
  store: DocStore,
  h: FeaturedHackathon,
): Promise<Array<{ build: FeaturedBuild; project: Project }>> {
  const index = await store.get<BuildIndex>(buildsKey(h.id));
  const links = Object.values(index?.items ?? {});
  const read = await Promise.all(
    links.map(async (link) => {
      const project = await readProject(store, link.projectId);
      const build = project ? buildOf(h, project, link) : null;
      return project && build ? { build, project } : null;
    }),
  );
  return read.filter((x): x is { build: FeaturedBuild; project: Project } => !!x);
}
