// Deleting a project and what hangs off it: its uploaded screenshots (those
// the remover may delete, see project-images.server.ts), its builds in
// featured hackathons, and the invitations still open for it. The project
// itself leaves a tombstone (projects.server.ts). Submissions to hosted
// hackathons are copies kept by the event, so they stay.

import type { DocStore } from "@/lib/records/doc-store.server";
import { featuredById } from "./featured";
import { removeBuild } from "./featured-builds.server";
import { deleteProjectImages } from "./project-images.server";
import type { Project } from "./projects";
import { deleteProject, dropInvite } from "./projects.server";

export async function removeProject(
  store: DocStore,
  p: Project,
  actor: string,
  now: number,
): Promise<void> {
  // Screenshots first: whether the remover may delete one depends on the
  // project's team, read from `p` before it goes.
  await deleteProjectImages(p, p.images, actor, now);
  for (const s of p.submissions) {
    if (!featuredById(s.eventId)) continue;
    await removeBuild(store, s.eventId, p.id).catch((err) =>
      console.error("projects: featured build not detached:", err),
    );
  }
  await deleteProject(store, p);
  for (const m of p.invited) await dropInvite(store, m, p.id);
}
