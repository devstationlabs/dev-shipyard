// Which of a project's hackathon entries anyone may see. A project's page and
// the gallery list the hackathons it was entered in; someone who is not on
// the project's team sees only the entries whose build is public now, by the
// same rule the event's own page uses:
//
//   hosted event      a published winner, or a shortlisted build once the
//                     organisers made the builds public (model.ts viewFor)
//   featured event    a shortlisted build or a winner, once DevStation's
//                     admins made the builds public (featured-builds.ts)
//
// A build only submitted is never shown to the public, not even as "entered
// in". The team always sees every entry and its status.

import type { DocStore } from "@/lib/records/doc-store.server";
import { FEATURED_HACKATHONS, featuredById } from "./featured";
import { readBuildLinks, readBuildSettings } from "./featured-builds.server";
import {
  buildStatus,
  phaseOf,
  submissionById,
  type BuildStatus,
  type Entries,
  type HackEvent,
} from "./model";
import type { Project, ProjectSubmission } from "./projects";
import { inChunks } from "./retry.server";
import { listSummaries, readEntries, readEvent } from "./store.server";

export interface BuildState {
  status: BuildStatus;
  /** Anyone may see it now. */
  public: boolean;
}

/** Whether a hosted event's build with this status shows to everyone. */
export function hostedBuildIsPublic(
  e: Pick<
    HackEvent,
    "published" | "startsAt" | "deadline" | "winnersPublishedAt" | "entriesPublic"
  >,
  status: BuildStatus,
  now = Date.now(),
): boolean {
  if (phaseOf(e, now) === "draft") return false;
  return status === "winner" || (e.entriesPublic === true && status === "shortlisted");
}

/** Whether a featured event's build with this status shows to everyone. */
export function featuredBuildIsPublic(buildsPublic: boolean, status: BuildStatus): boolean {
  return buildsPublic && status !== "submitted";
}

/** Reads events once per call, however many projects ask about them. */
export function eventReader(store: DocStore) {
  const events = new Map<string, Promise<{ event: HackEvent; entries: Entries } | null>>();
  return (id: string) => {
    let hit = events.get(id);
    if (!hit) {
      hit = (async () => {
        const event = await readEvent(store, id);
        return event ? { event, entries: await readEntries(store, id) } : null;
      })();
      events.set(id, hit);
    }
    return hit;
  };
}

/** Where each of the project's builds stands, by event id: its status and
 *  whether anyone may see it. Events and builds that are gone are left out. */
export async function buildStatesOf(
  store: DocStore,
  p: Project,
  read = eventReader(store),
  now = Date.now(),
): Promise<Record<string, BuildState>> {
  const out: Record<string, BuildState> = {};
  await Promise.all(
    p.submissions.map(async (s: ProjectSubmission) => {
      if (featuredById(s.eventId)) {
        const [links, settings] = await Promise.all([
          readBuildLinks(store, s.eventId),
          readBuildSettings(store, s.eventId),
        ]);
        const link = links.find((l) => l.projectId === p.id);
        if (!link) return;
        const status = link.status ?? "submitted";
        out[s.eventId] = { status, public: featuredBuildIsPublic(settings.buildsPublic, status) };
        return;
      }
      const got = await read(s.eventId);
      const sub = got && submissionById(got.entries, s.submissionId);
      if (!got || !sub) return;
      const status = buildStatus(got.event, sub);
      out[s.eventId] = { status, public: hostedBuildIsPublic(got.event, status, now) };
    }),
  );
  return out;
}

// --- every public build, for the gallery ----------------------------------------------

export const PUBLIC_BUILDS_TTL_MS = 30_000;
type PublicBuilds = Map<string, Array<{ eventId: string; status: BuildStatus }>>;
const cache = new WeakMap<DocStore, { at: number; builds: PublicBuilds }>();

/** Forget this instance's list of public builds (a status, visibility or
 *  winners change here). Other instances catch up within the TTL. */
export function invalidatePublicBuilds(store: DocStore): void {
  cache.delete(store);
}

/** Every project with a public build, by project id: the events it shows in
 *  and the status there. Kept per instance for PUBLIC_BUILDS_TTL_MS. */
export async function publicBuilds(store: DocStore, now = Date.now()): Promise<PublicBuilds> {
  const hit = cache.get(store);
  if (hit && now >= hit.at && now - hit.at < PUBLIC_BUILDS_TTL_MS) return hit.builds;
  const builds: PublicBuilds = new Map();
  const add = (projectId: string, eventId: string, status: BuildStatus) => {
    const list = builds.get(projectId) ?? [];
    list.push({ eventId, status });
    builds.set(projectId, list);
  };
  // Hosted events whose builds can be public: made public, or winners out.
  const hosted = (await listSummaries(store))
    .filter((s) => phaseOf(s, now) !== "draft" && (s.entriesPublic || s.winnersPublishedAt))
    .sort((a, b) => b.deadline - a.deadline)
    .slice(0, 200);
  await inChunks(hosted, 8, async (s) => {
    const event = await readEvent(store, s.id);
    if (!event) return;
    for (const entry of Object.values(await readEntries(store, s.id))) {
      const sub = entry.submission;
      if (!sub?.projectId) continue;
      const status = buildStatus(event, sub);
      if (hostedBuildIsPublic(event, status, now)) add(sub.projectId, event.id, status);
    }
  });
  for (const h of FEATURED_HACKATHONS) {
    if (!(await readBuildSettings(store, h.id)).buildsPublic) continue;
    for (const link of await readBuildLinks(store, h.id)) {
      const status = link.status ?? "submitted";
      if (featuredBuildIsPublic(true, status)) add(link.projectId, h.id, status);
    }
  }
  cache.set(store, { at: now, builds });
  return builds;
}
