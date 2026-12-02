import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { currentUser } from "@/lib/users/session.server";
import type { User } from "@/lib/users/model";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { RuleError, pid } from "@/lib/hackathons/model";
import {
  DEFAULT_ROLE,
  TEAM_ID,
  createTeam,
  declineTeam,
  editTeam,
  inviteToTeam,
  joinTeam,
  leaveStandingTeam,
  mayDeleteTeam,
  newTeamId,
  removeFromTeam,
  roleOf,
  setTeamRole,
  teamInputSchema,
  teamRoleSchema,
  viewTeam,
  type StandingTeam,
  type TeamInvite,
} from "@/lib/hackathons/teams";
import {
  changeTeam,
  deleteTeam,
  insertTeam,
  readTeam,
  teamInvitesOf,
  teamsOf,
} from "@/lib/hackathons/teams.server";
import { hackathonStore } from "@/lib/hackathons/store.server";
import { resolveNamed } from "@/lib/hackathons/people.server";
import { notify } from "@/lib/hackathons/notifications.server";
import { deleteTeamLogo } from "@/lib/hackathons/project-images.server";

// Standing teams (lib/hackathons/teams.ts has the rules).
//
// GET  /api/teams?mine=1          -> { teams, invites }  signed in: teams you
//                                    own or are on, and open invitations
// GET  /api/teams?id=…            -> { team }  anyone; invitations only for
//                                    the team (and an invitee's own); emails
//                                    only the owner typed, for the owner
// POST /api/teams { action, … }   -> { team }  signed in
//   create { team }   update { id, team }
//     team: { name, bio?, color?, logo? }; logo is an uploaded image's
//     address (api/project-images) or "" for none; left out, it is kept
//   invite { id, invites: [{ email, role }] }  (owner only; `email` may also
//     be an account id or linked wallet. The older { people: [email] } is
//     still taken, each with the role "Member"). The answer is the same
//     whether or not an address has an account: one without waits on the
//     team until someone confirms an account with it (teams.ts).
//   set-role { id, member, role }  (owner only; anyone on the team or
//     invited, the owner too; `member` is an emailInvites key for an
//     invitation by email)
//   join { id }   decline { id }   leave { id }
//   remove-member { id, member }   delete { id }  (owner only; `member` as
//     for set-role)
//
// A logo that is replaced or removed, or whose team is deleted, is deleted
// too when the person doing it uploaded it (best-effort).
//
// The actor is the signed-in account (session cookie), never one named in the
// body. Cross-site POSTs are refused before this runs (server.ts,
// csrf.server.ts).

const HOUR = 60 * 60 * 1000;
const id = z.string().regex(TEAM_ID);
const member = z.string().regex(/^[A-Za-z0-9_:.-]{3,80}$/);
const person = z.string().trim().min(1, "Enter an email").max(200);
const INVITES_MAX = 20;

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), team: z.unknown() }),
  z.object({ action: z.literal("update"), id, team: z.unknown() }),
  z.object({
    action: z.literal("invite"),
    id,
    invites: z
      .array(z.object({ email: person, role: teamRoleSchema }))
      .max(INVITES_MAX)
      .optional(),
    people: z.array(z.string().max(200)).max(INVITES_MAX).optional(),
  }),
  z.object({ action: z.literal("set-role"), id, member, role: teamRoleSchema }),
  z.object({ action: z.literal("join"), id }),
  z.object({ action: z.literal("decline"), id }),
  z.object({ action: z.literal("leave"), id }),
  z.object({ action: z.literal("remove-member"), id, member }),
  z.object({ action: z.literal("delete"), id }),
]);

const fail = (status: number, message: string) => Response.json({ ok: false, message }, { status });
const NO_STORE = () => fail(503, "Teams are not available on this deployment.");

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

// No account's email is ever looked up here: the only addresses a team
// shows are those its owner typed, to the owner (viewTeam).
const view = (t: StandingTeam, viewer: string | null) => viewTeam(t, viewer);

export const Route = createFileRoute("/api/teams")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const store = await hackathonStore();
        if (!store) return NO_STORE();
        if (!checkRateLimit(`teams:get:${clientKeyFromRequest(request)}`, 900, HOUR))
          return fail(429, "Too many requests. Try again later.");
        const url = new URL(request.url);
        const actor = await actorOf(request);
        const viewer = actor ? pid(actor.id) : null;
        try {
          const one = url.searchParams.get("id");
          if (one) {
            const t = await readTeam(store, one);
            if (!t) return fail(404, "No such team.");
            return Response.json(
              { ok: true, team: await view(t, viewer) },
              { headers: { "cache-control": "no-store" } },
            );
          }
          if (url.searchParams.has("mine")) {
            if (!viewer) return fail(401, "Sign in to see your teams.");
            const [mine, invites] = await Promise.all([
              teamsOf(store, viewer),
              teamInvitesOf(store, viewer),
            ]);
            return Response.json(
              {
                ok: true,
                teams: mine.map((t) => view(t, viewer)),
                invites: invites.map((t) => viewTeam(t, viewer)),
              },
              { headers: { "cache-control": "no-store" } },
            );
          }
          return fail(400, "Ask for ?mine=1 or ?id=<team>.");
        } catch (error) {
          if (error instanceof RuleError) return fail(error.status, error.message);
          console.error("teams:", error);
          return fail(500, "Could not load that. Try again.");
        }
      },

      POST: async ({ request }) => {
        const actor = await actorOf(request);
        if (!actor) return fail(401, "Sign in to DevStation Hackathons first.");
        const me = pid(actor.id);
        if (
          !checkRateLimit(`teams:post:${me}`, 120, HOUR) ||
          !checkRateLimit(`teams:post-ip:${clientKeyFromRequest(request)}`, 300, HOUR)
        )
          return fail(429, "Too many changes. Try again later.");
        const store = await hackathonStore();
        if (!store) return NO_STORE();
        const now = Date.now();
        try {
          const body = parse(actionSchema, await request.json().catch(() => null));
          const answer = async (t: StandingTeam | null) =>
            Response.json({ ok: true, team: t ? view(t, me) : null });
          const link = (teamId: string) => ({ to: "team" as const, id: teamId });

          switch (body.action) {
            case "create": {
              const input = parse(teamInputSchema, body.team);
              return answer(
                await insertTeam(store, createTeam(input, me, newTeamId(input.name), now)),
              );
            }
            case "update": {
              const input = parse(teamInputSchema, body.team);
              const { before, after } = await changeTeam(store, body.id, (t) =>
                editTeam(t, me, input, now),
              );
              if (before.logo && before.logo !== after.logo)
                await deleteTeamLogo(before.logo, me, now);
              return answer(after);
            }
            case "invite": {
              if (!checkRateLimit(`teams:invite:${me}`, 60, HOUR))
                throw new RuleError(429, "You are sending a lot of invitations. Try again later.");
              const asked = [
                ...(body.invites ?? []),
                ...(body.people ?? [])
                  .filter((p) => p.trim())
                  .map((email) => ({ email, role: DEFAULT_ROLE })),
              ];
              if (!asked.length) throw new RuleError(400, "invites: name someone to invite.");
              if (asked.length > INVITES_MAX)
                throw new RuleError(400, `invites: at most ${INVITES_MAX} at a time.`);
              // One at a time, so each role stays with its person. An
              // address with no confirmed account waits on the team; the
              // answer does not say which addresses have one.
              const invites: TeamInvite[] = [];
              const waiting: { email: string; role: string }[] = [];
              for (const { email, role } of asked) {
                const named = await resolveNamed(email, "invites");
                if (!named) continue;
                if ("pending" in named) waiting.push({ email: named.pending, role });
                else invites.push({ id: named.id, role, email: named.email });
              }
              const { before, after } = await changeTeam(store, body.id, (t) =>
                inviteToTeam(t, me, invites, now, waiting),
              );
              // Each person hears which role they are invited for.
              const byRole = new Map<string, string[]>();
              for (const m of after.invited.filter((x) => !before.invited.includes(x))) {
                const role = roleOf(after, m);
                byRole.set(role, [...(byRole.get(role) ?? []), m]);
              }
              for (const [role, people] of byRole)
                await notify(store, people, {
                  kind: "team-invite",
                  text: `${actor.name} invited you to join the team ${after.name} as ${role}`,
                  link: link(after.id),
                  actor: me,
                });
              return answer(after);
            }
            case "set-role": {
              const { after } = await changeTeam(store, body.id, (t) =>
                setTeamRole(t, me, body.member, body.role, now),
              );
              return answer(after);
            }
            case "join": {
              const { before, after } = await changeTeam(store, body.id, (t) =>
                joinTeam(t, me, now),
              );
              if (!before.members.includes(me)) {
                await notify(store, [after.owner], {
                  kind: "team-joined",
                  text: `${actor.name} accepted your invite to ${after.name}`,
                  link: link(after.id),
                  actor: me,
                });
                await notify(store, after.members, {
                  kind: "team-joined",
                  text: `${actor.name} joined ${after.name}`,
                  link: link(after.id),
                  actor: me,
                });
              }
              return answer(after);
            }
            case "decline": {
              const { after } = await changeTeam(store, body.id, (t) => declineTeam(t, me, now));
              return answer(after);
            }
            case "leave": {
              const { after } = await changeTeam(store, body.id, (t) =>
                leaveStandingTeam(t, me, now),
              );
              return answer(after);
            }
            case "remove-member": {
              const { after } = await changeTeam(store, body.id, (t) =>
                removeFromTeam(t, me, body.member, now),
              );
              return answer(after);
            }
            case "delete": {
              const t = await readTeam(store, body.id);
              if (!t) throw new RuleError(404, "No such team.");
              mayDeleteTeam(t, me);
              await deleteTeam(store, t, now);
              if (t.logo) await deleteTeamLogo(t.logo, me, now);
              return answer(null);
            }
          }
        } catch (error) {
          if (error instanceof RuleError) return fail(error.status, error.message);
          console.error("teams:", error);
          return fail(500, "Could not save that. Try again.");
        }
      },
    },
  },
});
