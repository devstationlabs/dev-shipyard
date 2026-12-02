import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { currentUser } from "@/lib/users/session.server";
import type { User } from "@/lib/users/model";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { adminList, isAdmin } from "@/lib/hackathons/hosting";
import { featuredById } from "@/lib/hackathons/featured";
import {
  checkAttach,
  checkDetach,
  featuredSubmissionId,
  viewBuilds,
} from "@/lib/hackathons/featured-builds";
import {
  addBuild,
  buildStatusOf,
  readBuildSettings,
  readBuilds,
  readBuildsOf,
  removeBuild,
  setBuildStatus,
  setBuildsPublic,
} from "@/lib/hackathons/featured-builds.server";
import { BUILD_STATUSES, PROJECT_ID, RuleError, pid } from "@/lib/hackathons/model";
import { linkSubmission, unlinkSubmission } from "@/lib/hackathons/projects";
import { changeProject, readProject } from "@/lib/hackathons/projects.server";
import { hackathonStore } from "@/lib/hackathons/store.server";
import { invalidatePublicBuilds } from "@/lib/hackathons/public-builds.server";
import type { FeaturedHackathon } from "@/lib/hackathons/featured";
import type { DocStore } from "@/lib/records/doc-store.server";
import { notify } from "@/lib/hackathons/notifications.server";
import { wonText } from "@/lib/hackathons/notifications";

// Builds for a featured hackathon (lib/hackathons/featured-builds.ts).
//
// GET  /api/featured-builds?id=<event>   -> { buildsPublic, admin, count, builds, mine }
// POST { action: "attach", id, projectId }      a project's team adds it
// POST { action: "detach", id, projectId }      a project's team removes it
// POST { action: "visibility", id, public }     DevStation's hackathon admins
//                                               (HACKATHON_ORGANISERS) show
//                                               the builds or keep them private
// POST { action: "status", id, projectId, status }  admins: submitted,
//                                               shortlisted or winner
//
// The actor is the signed-in account (session cookie), never one named in
// the body.

const HOUR = 60 * 60_000;
const eventId = z.string().regex(/^[a-z0-9-]{1,60}$/);

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("attach"), id: eventId, projectId: z.string().regex(PROJECT_ID) }),
  z.object({ action: z.literal("detach"), id: eventId, projectId: z.string().regex(PROJECT_ID) }),
  z.object({ action: z.literal("visibility"), id: eventId, public: z.boolean() }),
  z.object({
    action: z.literal("status"),
    id: eventId,
    projectId: z.string().regex(PROJECT_ID),
    status: z.enum(BUILD_STATUSES),
  }),
]);

const fail = (status: number, message: string) => Response.json({ ok: false, message }, { status });
const NO_STORE = () => fail(503, "Hackathon records are not available on this deployment.");

async function actorOf(request: Request): Promise<User | null> {
  const user = await currentUser(request);
  return user?.emailVerified ? user : null;
}

const adminOf = (user: User | null) => isAdmin(user, adminList(process.env.HACKATHON_ORGANISERS));

/** What `viewer` sees of an event's builds. The full list (every attached
 *  project read) is needed only when the builds are public or the viewer is
 *  an admin, and is kept per instance for a short while
 *  (featured-builds.server.ts); while they are private anyone else sees only
 *  their own, so only their projects are read. */
async function buildsFor(
  store: DocStore,
  h: FeaturedHackathon,
  viewer: string | null,
  admin: boolean,
) {
  const settings = await readBuildSettings(store, h.id);
  const rows =
    settings.buildsPublic || admin
      ? await readBuilds(store, h)
      : viewer
        ? await readBuildsOf(store, h, viewer)
        : [];
  return viewBuilds(rows, settings, viewer, admin);
}

export const Route = createFileRoute("/api/featured-builds")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const store = await hackathonStore();
        if (!store) return NO_STORE();
        if (!checkRateLimit(`fbuilds:get:${clientKeyFromRequest(request)}`, 900, HOUR))
          return fail(429, "Too many requests. Try again later.");
        const h = featuredById(new URL(request.url).searchParams.get("id") ?? "");
        if (!h) return fail(404, "No such hackathon.");
        try {
          const actor = await actorOf(request);
          return Response.json(
            {
              ok: true,
              ...(await buildsFor(store, h, actor ? pid(actor.id) : null, adminOf(actor))),
            },
            { headers: { "cache-control": "no-store" } },
          );
        } catch (error) {
          console.error("featured builds:", error);
          return fail(500, "Could not load the builds. Try again.");
        }
      },

      POST: async ({ request }) => {
        const actor = await actorOf(request);
        if (!actor) return fail(401, "Sign in to DevStation Hackathons first.");
        const me = pid(actor.id);
        if (
          !checkRateLimit(`fbuilds:post:${me}`, 120, HOUR) ||
          !checkRateLimit(`fbuilds:post-ip:${clientKeyFromRequest(request)}`, 300, HOUR)
        )
          return fail(429, "Too many changes. Try again later.");
        const store = await hackathonStore();
        if (!store) return NO_STORE();
        const parsed = actionSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail(400, "That request could not be read.");
        const body = parsed.data;
        const h = featuredById(body.id);
        if (!h) return fail(404, "No such hackathon.");
        const now = Date.now();
        try {
          switch (body.action) {
            case "visibility": {
              if (!adminOf(actor))
                throw new RuleError(403, "Only DevStation's admins choose who sees these builds.");
              await setBuildsPublic(store, h.id, body.public, me, now);
              break;
            }
            case "status": {
              if (!adminOf(actor))
                throw new RuleError(403, "Only DevStation's admins change a build's status.");
              const was = await buildStatusOf(store, h.id, body.projectId);
              await setBuildStatus(store, h.id, body.projectId, body.status);
              const p = body.status !== was ? await readProject(store, body.projectId) : null;
              if (p && body.status !== "submitted")
                await notify(store, [p.owner, ...p.members], {
                  kind: body.status === "winner" ? "won" : "shortlisted",
                  text:
                    body.status === "winner"
                      ? wonText("", p.title, h.title)
                      : `Your build ${p.title} was shortlisted in ${h.title}`,
                  link: { to: "event", id: h.id },
                  actor: me,
                });
              break;
            }
            case "attach": {
              const p = await readProject(store, body.projectId);
              if (!p) throw new RuleError(404, "No such project.");
              checkAttach(h, p, me, now);
              await changeProject(store, p.id, (cur) => {
                checkAttach(h, cur, me, now);
                return linkSubmission(cur, {
                  eventId: h.id,
                  eventTitle: h.title,
                  submissionId: featuredSubmissionId(h.id),
                  at: cur.submissions.find((s) => s.eventId === h.id)?.at ?? now,
                });
              });
              try {
                await addBuild(store, h.id, { projectId: p.id, by: me, at: now });
              } catch (error) {
                await changeProject(store, p.id, (cur) => unlinkSubmission(cur, h.id)).catch(
                  () => undefined,
                );
                throw error;
              }
              break;
            }
            case "detach": {
              const p = await readProject(store, body.projectId);
              if (!p) throw new RuleError(404, "No such project.");
              checkDetach(p, me);
              await removeBuild(store, h.id, p.id);
              await changeProject(store, p.id, (cur) => unlinkSubmission(cur, h.id));
              break;
            }
          }
          // What shows in the gallery and on project pages changed.
          invalidatePublicBuilds(store);
          return Response.json({ ok: true, ...(await buildsFor(store, h, me, adminOf(actor))) });
        } catch (error) {
          if (error instanceof RuleError) return fail(error.status, error.message);
          console.error("featured builds:", error);
          return fail(500, "Could not save that. Try again.");
        }
      },
    },
  },
});
