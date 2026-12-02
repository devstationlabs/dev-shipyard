// Deleting a project and what hangs off it: its uploaded images (screenshots
// and images in its description, those the remover may delete and that
// nothing else of theirs still shows, see project-images.server.ts), its
// builds in featured hackathons, and the invitations still open for it. The
// project itself leaves a tombstone (projects.server.ts). Submissions to
// hosted hackathons are copies kept by the event, so they stay.

import type { DocStore } from "@/lib/records/doc-store.server";
import { featuredById } from "./featured";
import { removeBuild } from "./featured-builds.server";
import { deleteProjectImages } from "./project-images.server";
import { projectImageUrls, type Project } from "./projects";
import { deleteProject, dropInvite, projectsOf } from "./projects.server";
import { teamsOf } from "./teams.server";

/**
 * The uploaded-image addresses `account` still shows somewhere other than
 * project `except`: in their other projects (screenshots and descriptions)
 * and as their standing teams' logos. An image uploaded for no project (while
 * a project was being created, or a logo) may be used in several places, so
 * it is only deleted from one when no other uses it.
 */
export async function urlsInUse(
  store: DocStore,
  account: string,
  except: string,
): Promise<Set<string>> {
  const [projects, teams] = await Promise.all([
    projectsOf(store, account),
    teamsOf(store, account),
  ]);
  const used = new Set<string>();
  for (const p of projects) if (p.id !== except) for (const u of projectImageUrls(p)) used.add(u);
  for (const t of teams) if (t.logo) used.add(t.logo);
  return used;
}

/** Delete the uploaded images project `p` no longer uses now that it is
 *  `after` (null: deleted), as `actor`. Best-effort: never throws. */
export async function dropUnusedImages(
  store: DocStore,
  p: Project,
  after: Project | null,
  actor: string,
  now: number,
): Promise<void> {
  const still = new Set(after ? projectImageUrls(after) : []);
  const dropped = projectImageUrls(p).filter((u) => !still.has(u));
  if (!dropped.length) return;
  try {
    const keep = await urlsInUse(store, actor, p.id);
    await deleteProjectImages(after ?? p, dropped, actor, now, keep);
  } catch (err) {
    console.error("projects: images not deleted:", err);
  }
}

export async function removeProject(
  store: DocStore,
  p: Project,
  actor: string,
  now: number,
): Promise<void> {
  // Images first: whether the remover may delete one depends on the
  // project's team, read from `p` before it goes.
  await dropUnusedImages(store, p, null, actor, now);
  for (const s of p.submissions) {
    if (!featuredById(s.eventId)) continue;
    await removeBuild(store, s.eventId, p.id).catch((err) =>
      console.error("projects: featured build not detached:", err),
    );
  }
  await deleteProject(store, p);
  for (const m of p.invited) await dropInvite(store, m, p.id);
}
