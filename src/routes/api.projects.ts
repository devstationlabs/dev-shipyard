import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { currentUser } from "@/lib/users/session.server";
import type { User } from "@/lib/users/model";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import {
  PROJECT_ID,
  RuleError,
  buildStatus,
  phaseOf,
  pid,
  submissionById,
  type BuildStatus,
} from "@/lib/hackathons/model";
import {
  COMMENT_ID,
  addComment,
  commentInputSchema,
  deleteComment,
  newCommentId,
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
import { deleteProjectImages } from "@/lib/hackathons/project-images.server";
import { removeProject } from "@/lib/hackathons/project-removal.server";
import {
  changeProject,
  dropInvite,
  gallery,
  insertProject,
  invitesOf,
  noteInvites,
  projectsOf,
  readProject,
  changeComments,
  readComments,
} from "@/lib/hackathons/projects.server";
import { userStore } from "@/lib/users/store.server";
import { commentNoticeMessage, sendMail } from "@/lib/mail.server";
import { UNCHANGED } from "@/lib/records/doc-store.server";
import {
  hackathonStore,
  listSummaries,
  readEntries,
  readEvent,
} from "@/lib/hackathons/store.server";
import { buildStatusOf } from "@/lib/hackathons/featured-builds.server";
import { resolvePeople } from "@/lib/hackathons/people.server";
import { featuredById, featuredPhase } from "@/lib/hackathons/featured";
import type { DocStore } from "@/lib/records/doc-store.server";
import { notify, notifyLike } from "@/lib/hackathons/notifications.server";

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
  z.object({ action: z.literal("comment"), id, comment: z.unknown() }),
  z.object({
    action: z.literal("delete-comment"),
    id,
    commentId: z.string().regex(COMMENT_ID),
  }),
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

/** Where the project's build stands in each hackathon it was entered in
 *  (SUBMITTED, SHORTLISTED or WINNER), by event id. For its team only. */
async function statusesOf(store: DocStore, p: Project): Promise<Record<string, BuildStatus>> {
  const out: Record<string, BuildStatus> = {};
  await Promise.all(
    p.submissions.map(async (s) => {
      if (featuredById(s.eventId)) {
        const status = await buildStatusOf(store, s.eventId, p.id);
        if (status) out[s.eventId] = status;
        return;
      }
      const event = await readEvent(store, s.eventId);
      const sub = event && submissionById(await readEntries(store, s.eventId), s.submissionId);
      if (event && sub) out[s.eventId] = buildStatus(event, sub);
    }),
  );
  return out;
}

/** Each hackathon the project was submitted to, with where it stands and any
 *  prize it won (once the winners are published); the team also sees each
 *  build's status. */
async function entriesOf(store: DocStore, p: Project, team: boolean) {
  if (!p.submissions.length) return [];
  const now = Date.now();
  const summaries = new Map((await listSummaries(store)).map((s) => [s.id, s]));
  const statuses = team ? await statusesOf(store, p) : {};
  return Promise.all(
    p.submissions.map(async (s) => {
      const summary = summaries.get(s.eventId);
      const featured = summary ? null : featuredById(s.eventId);
      const phase = summary
        ? phaseOf(summary, now)
        : featured
          ? featuredPhase(featured, now)
          : null;
      let prize: string | null = null;
      if (phase === "ended" || phase === "judging") {
        const event = await readEvent(store, s.eventId);
        if (event?.winnersPublishedAt) {
          const won = event.winners.filter((w) => w.submissionId === s.submissionId);
          if (won.length) prize = won.map((w) => w.prize).join(", ");
        }
      }
      return {
        ...s,
        eventTitle: summary?.title ?? s.eventTitle,
        phase,
        prize,
        status: statuses[s.eventId] ?? null,
      };
    }),
  );
}

/** Email the project's owner about a new comment, at most once every ten
 *  minutes per project (kept in the store, so every instance agrees), and
 *  never about their own. The email is fixed text and a link: nothing the
 *  commenter wrote goes into it (mail.server.ts). Never throws: the comment
 *  is saved whether or not the email goes, and a failure is logged. */
const COMMENT_MAIL_EVERY_MS = 10 * 60_000;
async function tellTheTeam(store: DocStore, p: Project, from: User, now: number) {
  try {
    if (from.id === p.owner) return;
    let due = false;
    await store.updateIf<{ at: number }>(`comment-mail/${p.id}`, (last) => {
      due = now - (last?.at ?? 0) >= COMMENT_MAIL_EVERY_MS;
      return due ? { at: now } : UNCHANGED;
    });
    if (!due) return;
    const owner = await (await userStore())?.byId(p.owner);
    if (!owner?.emailVerified) return;
    const sent = await sendMail({ to: owner.email, ...commentNoticeMessage(p.title, p.id) });
    if (!sent.ok) console.warn(`projects: comment email not sent (${sent.reason})`);
  } catch (error) {
    console.error("projects: comment email:", error);
  }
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
            const [entries, comments] = await Promise.all([
              entriesOf(store, p, view.role !== "viewer"),
              readComments(store, p.id),
            ]);
            return Response.json({ ok: true, project: view, entries, comments });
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
                projects: (
                  await Promise.all(
                    mine.map(async (p) => {
                      const view = viewProject(p, viewer);
                      return view ? { ...view, statuses: await statusesOf(store, p) } : null;
                    }),
                  )
                )
                  .filter((v) => !!v)
                  .sort((a, b) => b.updatedAt - a.updatedAt),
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
              let before: string[] = [];
              const saved = await changeProject(store, body.id, (p) => {
                before = p.images;
                return editProject(p, me, input, now);
              });
              // Screenshots taken off the project are deleted (those this
              // person may delete: see project-images.server.ts).
              const dropped = before.filter((u) => !saved.images.includes(u));
              if (dropped.length) await deleteProjectImages(saved, dropped, me, now);
              return answer(saved);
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
              await notify(
                store,
                saved.invited.filter((m) => !previous.includes(m)),
                {
                  kind: "team-invite",
                  text: `${actor.name} invited you to join ${saved.title}`,
                  link: { to: "project", id: saved.id },
                  actor: me,
                },
              );
              return answer(saved);
            }
            case "join": {
              let wasMember = false;
              const saved = await changeProject(store, body.id, (p) => {
                wasMember = p.members.includes(me);
                return joinProject(p, me, now);
              });
              await dropInvite(store, me, body.id);
              if (!wasMember) {
                const link = { to: "project" as const, id: saved.id };
                await notify(store, [saved.owner], {
                  kind: "team-joined",
                  text: `${actor.name} accepted your invite to ${saved.title}`,
                  link,
                  actor: me,
                });
                await notify(store, saved.members, {
                  kind: "team-joined",
                  text: `${actor.name} joined ${saved.title}`,
                  link,
                  actor: me,
                });
              }
              return answer(saved);
            }
            case "decline":
            case "leave": {
              const saved = await changeProject(store, body.id, (p) => leaveProject(p, me, now));
              await dropInvite(store, me, body.id);
              return Response.json({ ok: true, project: viewProject(saved, me) });
            }
            case "like": {
              const saved = await changeProject(store, body.id, (p) =>
                likeProject(p, me, body.like),
              );
              if (body.like)
                await notifyLike(store, [saved.owner, ...saved.members], {
                  projectId: saved.id,
                  projectTitle: saved.title,
                  actor: me,
                  actorName: actor.name,
                });
              return answer(saved);
            }
            case "comment": {
              if (!checkRateLimit(`proj:comment:${me}`, 30, HOUR))
                throw new RuleError(429, "You are commenting a lot. Try again in a while.");
              const input = parse(commentInputSchema, body.comment);
              const p = await readProject(store, body.id);
              if (!p || !viewProject(p, me)) throw new RuleError(404, "No such project.");
              const comments = await changeComments(store, p.id, (items) =>
                addComment(items, p, me, input, newCommentId(), now),
              );
              await tellTheTeam(store, p, actor, now);
              const link = { to: "project" as const, id: p.id };
              const team = [p.owner, ...p.members];
              await notify(store, team, {
                kind: "comment",
                text: `${actor.name} commented on ${p.title}`,
                link,
                actor: me,
              });
              const parent = input.parentId ? comments.find((c) => c.id === input.parentId) : null;
              if (parent && !team.includes(parent.by))
                await notify(store, [parent.by], {
                  kind: "reply",
                  text: `${actor.name} replied to your comment on ${p.title}`,
                  link,
                  actor: me,
                });
              return Response.json({ ok: true, project: viewProject(p, me), comments });
            }
            case "delete-comment": {
              const p = await readProject(store, body.id);
              if (!p || !viewProject(p, me)) throw new RuleError(404, "No such project.");
              const comments = await changeComments(store, p.id, (items) =>
                deleteComment(items, p, me, body.commentId),
              );
              return Response.json({ ok: true, project: viewProject(p, me), comments });
            }
            case "delete": {
              const p = await readProject(store, body.id);
              if (!p) throw new RuleError(404, "No such project.");
              mayDelete(p, me);
              await removeProject(store, p, me, now);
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
