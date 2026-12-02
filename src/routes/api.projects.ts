import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { currentUser } from "@/lib/users/session.server";
import type { User } from "@/lib/users/model";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { PROJECT_ID, RuleError, phaseOf, pid } from "@/lib/hackathons/model";
import {
  createProject,
  editProject,
  inviteToProject,
  joinProject,
  leaveProject,
  likeProject,
  mayDelete,
  newProjectId,
  projectInputSchema,
  projectSummary,
  publishProject,
  viewProject,
  type Project,
} from "@/lib/hackathons/projects";
import {
  changeProject,
  deleteProject,
  dropInvite,
  gallery,
  insertProject,
  invitesOf,
  noteInvites,
  projectsOf,
  readProject,
} from "@/lib/hackathons/projects.server";
import { hackathonStore, listSummaries, readEvent } from "@/lib/hackathons/store.server";
import { resolvePeople } from "@/lib/hackathons/people.server";
import type { DocStore } from "@/lib/records/doc-store.server";

// Builders' projects (lib/hackathons/projects.ts has the rules).
//
// GET  /api/projects                 -> { projects }  published, for the gallery
// GET  /api/projects?id=…            -> { project, entries }
// GET  /api/projects?mine=1          -> { projects, invites }  signed in
// GET  /api/projects?by=<account>    -> { projects }  someone's published ones
// POST /api/projects { action, … }   -> { project }   signed in
//
// The actor is the signed-in account (session cookie), never one named in
// the body.

const HOUR = 60 * 60 * 1000;
const id = z.string().regex(PROJECT_ID);

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), project: z.unknown() }),
  z.object({ action: z.literal("update"), id, project: z.unknown() }),
  z.object({ action: z.literal("publish"), id, published: z.boolean() }),
  z.object({ action: z.literal("invite"), id, people: z.array(z.string().max(200)).max(20) }),
  z.object({ action: z.literal("join"), id }),
  z.object({ action: z.literal("decline"), id }),
  z.object({ action: z.literal("leave"), id }),
  z.object({ action: z.literal("like"), id, like: z.boolean() }),
  z.object({ action: z.literal("delete"), id }),
]);

const fail = (status: number, message: string) => Response.json({ ok: false, message }, { status });

async function actorOf(request: Request): Promise<User | null> {
  const user = await currentUser(request);
  return user?.emailVerified ? user : null;
}

function parse<S extends z.ZodTypeAny>(schema: S, raw: unknown): z.output<S> {
  const r = schema.safeParse(raw);
  if (!r.success) {
    const first = r.error.issues[0];
    throw new RuleError(
      400,
      first ? `${first.path.join(".") || "input"}: ${first.message}` : "Malformed request.",
    );
  }
  return r.data;
}

/** Each hackathon the project was submitted to, with where it stands and any
 *  prize it won (once the winners are published). */
async function entriesOf(store: DocStore, p: Project) {
  if (!p.submissions.length) return [];
  const now = Date.now();
  const summaries = new Map((await listSummaries(store)).map((s) => [s.id, s]));
  return Promise.all(
    p.submissions.map(async (s) => {
      const summary = summaries.get(s.eventId);
      const phase = summary ? phaseOf(summary, now) : null;
      let prize: string | null = null;
      if (phase === "ended" || phase === "judging") {
        const event = await readEvent(store, s.eventId);
        if (event?.winnersPublishedAt) {
          const won = event.winners.filter((w) => w.submissionId === s.submissionId);
          if (won.length) prize = won.map((w) => w.prize).join(", ");
        }
      }
      return { ...s, eventTitle: summary?.title ?? s.eventTitle, phase, prize };
    }),
  );
}

export const Route = createFileRoute("/api/projects")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const store = await hackathonStore();
        if (!store) return fail(503, "Projects are not available on this deployment.");
        if (!checkRateLimit(`proj:get:${clientKeyFromRequest(request)}`, 900, HOUR))
          return fail(429, "Too many requests. Try again later.");
        const url = new URL(request.url);
        const actor = await actorOf(request);
        const viewer = actor ? pid(actor.id) : null;
        try {
          const one = url.searchParams.get("id");
          if (one) {
            const p = await readProject(store, one);
            const view = p ? viewProject(p, viewer) : null;
            if (!p || !view) return fail(404, "No such project.");
            return Response.json({ ok: true, project: view, entries: await entriesOf(store, p) });
          }
          if (url.searchParams.has("mine")) {
            if (!viewer) return fail(401, "Sign in to see your projects.");
            const [mine, invites] = await Promise.all([
              projectsOf(store, viewer),
              invitesOf(store, viewer),
            ]);
            return Response.json(
              {
                ok: true,
                projects: mine
                  .map((p) => viewProject(p, viewer))
                  .filter(Boolean)
                  .sort((a, b) => b!.updatedAt - a!.updatedAt),
                invites: invites.map((p) => ({ ...projectSummary(p), published: p.published })),
              },
              { headers: { "cache-control": "no-store" } },
            );
          }
          const by = url.searchParams.get("by");
          const list = await gallery(store);
          return Response.json({
            ok: true,
            projects: by ? list.filter((p) => p.owner === by || p.members.includes(by)) : list,
          });
        } catch (error) {
          if (error instanceof RuleError) return fail(error.status, error.message);
          console.error("projects:", error);
          return fail(500, "Could not load that. Try again.");
        }
      },

      POST: async ({ request }) => {
        const actor = await actorOf(request);
        if (!actor) return fail(401, "Sign in to DevStation Hackathons first.");
        const me = pid(actor.id);
        if (
          !checkRateLimit(`proj:post:${me}`, 200, HOUR) ||
          !checkRateLimit(`proj:post-ip:${clientKeyFromRequest(request)}`, 400, HOUR)
        )
          return fail(429, "Too many changes. Try again later.");
        const store = await hackathonStore();
        if (!store) return fail(503, "Projects are not available on this deployment.");
        const now = Date.now();
        try {
          const body = parse(actionSchema, await request.json().catch(() => null));
          const answer = (p: Project) => Response.json({ ok: true, project: viewProject(p, me) });

          switch (body.action) {
            case "create": {
              const input = parse(projectInputSchema, body.project);
              const p = createProject(input, me, newProjectId(input.title), now);
              return answer(await insertProject(store, p));
            }
            case "update": {
              const input = parse(projectInputSchema, body.project);
              return answer(
                await changeProject(store, body.id, (p) => editProject(p, me, input, now)),
              );
            }
            case "publish":
              return answer(
                await changeProject(store, body.id, (p) =>
                  publishProject(p, me, body.published, now),
                ),
              );
            case "invite": {
              const people = (await resolvePeople(body.people, "teammates")) as string[];
              let previous: string[] = [];
              const saved = await changeProject(store, body.id, (p) => {
                previous = p.invited;
                return inviteToProject(p, me, people, now);
              });
              await noteInvites(store, saved, previous);
              return answer(saved);
            }
            case "join": {
              const saved = await changeProject(store, body.id, (p) => joinProject(p, me, now));
              await dropInvite(store, me, body.id);
              return answer(saved);
            }
            case "decline":
            case "leave": {
              const saved = await changeProject(store, body.id, (p) => leaveProject(p, me, now));
              await dropInvite(store, me, body.id);
              return Response.json({ ok: true, project: viewProject(saved, me) });
            }
            case "like":
              return answer(
                await changeProject(store, body.id, (p) => likeProject(p, me, body.like)),
              );
            case "delete": {
              const p = await readProject(store, body.id);
              if (!p) throw new RuleError(404, "No such project.");
              mayDelete(p, me);
              await deleteProject(store, p);
              for (const m of p.invited) await dropInvite(store, m, p.id);
              return Response.json({ ok: true, project: null });
            }
          }
        } catch (error) {
          if (error instanceof RuleError) return fail(error.status, error.message);
          console.error("projects:", error);
          return fail(500, "Could not save that. Try again.");
        }
      },
    },
  },
});
