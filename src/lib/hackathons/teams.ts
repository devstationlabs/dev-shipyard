// Standing teams: a group of builders that belongs to an account and outlives
// any one hackathon or project ("Orbit Labs", the same four people every
// time). A team is a name, a short bio and an avatar colour, its owner, the
// members who accepted an invitation while signed in, and the invitations
// still open.
//
// A standing team only fills things in: registering for a hosted hackathon as
// one of your teams pre-fills the event team's name and invites its members
// through the event's own invitations (each still accepts for the event
// themselves), and a new project can invite them the same way. Event entries
// and project teams keep their own teams exactly as before.
//
// Who may do what:
//   owner     renames it, invites people (by email), removes members and
//             cancels invitations, deletes the team
//   members   see who is on it and who is invited; leave
//   invitee   sees the team and their own invitation; joins or declines
//   anyone    sees its name, bio and members (never the invitations)
//
// Everything here is pure; teams.server.ts stores it and api/teams applies
// these functions with compare-and-swap.

import { z } from "zod";
import { MAX_TEAM, RuleError, pid } from "./model";

/** People on a team besides its owner, members and invitations together: as
 *  many as one event team can invite, so a team always fits an event. */
export const TEAM_SIZE_MAX = MAX_TEAM;
/** Teams an account may own. */
export const TEAMS_PER_OWNER = 20;
export const TEAM_ID = /^t-[a-z0-9-]{3,60}$/;

/** Avatar colours, by name; the hex is the swatch the pages paint. */
export const TEAM_COLORS = {
  orange: "#f25a2c",
  violet: "#7c5cff",
  blue: "#2f7cf6",
  teal: "#0fa3a3",
  green: "#2e9b5f",
  rose: "#e2456f",
  amber: "#d9930d",
  slate: "#4b5568",
} as const;
export type TeamColor = keyof typeof TEAM_COLORS;
export const TEAM_COLOR_NAMES = Object.keys(TEAM_COLORS) as TeamColor[];

export const teamInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Give the team a name of at least 2 characters")
    .max(40, "Keep the name to 40 characters"),
  bio: z.string().trim().max(160, "Keep the bio to 160 characters").default(""),
  color: z.enum(TEAM_COLOR_NAMES as [TeamColor, ...TeamColor[]]).default("orange"),
});
export type TeamInput = z.output<typeof teamInputSchema>;

export interface StandingTeam extends TeamInput {
  id: string;
  owner: string;
  /** Accepted while signed in (account ids), the owner not included. */
  members: string[];
  /** Invited and not answered yet (account ids). */
  invited: string[];
  createdAt: number;
  updatedAt: number;
}

/** Names are unique per owner, whatever their case and spacing. */
export const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

export function newTeamId(name: string): string {
  const slug =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "team";
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(4)))
    .map((b) => b.toString(36).padStart(2, "0"))
    .join("")
    .slice(0, 6);
  const id = `t-${slug}-${rand}`;
  if (!TEAM_ID.test(id)) throw new RuleError(500, "Could not make a team id.");
  return id;
}

export function createTeam(input: TeamInput, by: string, id: string, now: number): StandingTeam {
  return {
    ...input,
    name: input.name.replace(/\s+/g, " "),
    id,
    owner: pid(by),
    members: [],
    invited: [],
    createdAt: now,
    updatedAt: now,
  };
}

const isOwner = (t: StandingTeam, by: string) => t.owner === pid(by);

export function editTeam(t: StandingTeam, by: string, input: TeamInput, now: number): StandingTeam {
  if (!isOwner(t, by)) throw new RuleError(403, "Only the team's owner can change it.");
  return { ...t, ...input, name: input.name.replace(/\s+/g, " "), updatedAt: now };
}

/** Invite more people (account ids). Those already on the team or invited are
 *  skipped; the owner cannot invite themselves. */
export function inviteToTeam(
  t: StandingTeam,
  by: string,
  people: string[],
  now: number,
): StandingTeam {
  if (!isOwner(t, by)) throw new RuleError(403, "Only the team's owner invites people.");
  const fresh = [...new Set(people.map(pid))].filter(
    (p) => p !== t.owner && !t.members.includes(p) && !t.invited.includes(p),
  );
  if (!fresh.length) return t;
  const invited = [...t.invited, ...fresh];
  if (t.members.length + invited.length > TEAM_SIZE_MAX)
    throw new RuleError(
      400,
      `A team has at most ${TEAM_SIZE_MAX} people besides its owner, invitations included.`,
    );
  return { ...t, invited, updatedAt: now };
}

export function joinTeam(t: StandingTeam, by: string, now: number): StandingTeam {
  const me = pid(by);
  if (t.members.includes(me)) return t;
  if (!t.invited.includes(me)) throw new RuleError(403, "You were not invited to this team.");
  return {
    ...t,
    invited: t.invited.filter((m) => m !== me),
    members: [...t.members, me],
    updatedAt: now,
  };
}

export function declineTeam(t: StandingTeam, by: string, now: number): StandingTeam {
  const me = pid(by);
  if (!t.invited.includes(me)) throw new RuleError(404, "There is no invitation for you.");
  return { ...t, invited: t.invited.filter((m) => m !== me), updatedAt: now };
}

export function leaveStandingTeam(t: StandingTeam, by: string, now: number): StandingTeam {
  const me = pid(by);
  if (me === t.owner) throw new RuleError(409, "The owner cannot leave; delete the team instead.");
  if (!t.members.includes(me)) throw new RuleError(404, "You are not on this team.");
  return { ...t, members: t.members.filter((m) => m !== me), updatedAt: now };
}

/** The owner takes someone off the team, or cancels their invitation. */
export function removeFromTeam(
  t: StandingTeam,
  by: string,
  who: string,
  now: number,
): StandingTeam {
  if (!isOwner(t, by)) throw new RuleError(403, "Only the team's owner removes people.");
  const p = pid(who);
  if (p === t.owner) throw new RuleError(409, "The owner cannot be removed; delete the team.");
  if (!t.members.includes(p) && !t.invited.includes(p))
    throw new RuleError(404, "They are not on this team.");
  return {
    ...t,
    members: t.members.filter((m) => m !== p),
    invited: t.invited.filter((m) => m !== p),
    updatedAt: now,
  };
}

export function mayDeleteTeam(t: StandingTeam, by: string) {
  if (!isOwner(t, by)) throw new RuleError(403, "Only the team's owner can delete it.");
}

/** What a team's page shows to `viewer`. Invitations (and the emails of the
 *  people on it) are for the team only: an invitee sees their own, a stranger
 *  none. `emails` maps account ids to emails, for the team's eyes. */
export function viewTeam(
  t: StandingTeam,
  viewer: string | null,
  emails: Record<string, string> = {},
) {
  const me = viewer ? pid(viewer) : null;
  const owner = !!me && me === t.owner;
  const member = !!me && t.members.includes(me);
  const invitee = !!me && t.invited.includes(me);
  const inside = owner || member;
  return {
    id: t.id,
    name: t.name,
    bio: t.bio,
    color: t.color,
    owner: t.owner,
    members: t.members,
    invited: inside ? t.invited : invitee ? [me] : [],
    emails: inside
      ? Object.fromEntries(
          [t.owner, ...t.members, ...t.invited]
            .filter((id) => emails[id])
            .map((id) => [id, emails[id]]),
        )
      : {},
    role: owner
      ? ("owner" as const)
      : member
        ? ("member" as const)
        : invitee
          ? ("invited" as const)
          : ("viewer" as const),
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}
export type TeamView = ReturnType<typeof viewTeam>;

/** The people on a team, owner first. */
export const peopleOf = (t: Pick<StandingTeam, "owner" | "members">) => [t.owner, ...t.members];

/**
 * Registering for a hosted hackathon as one of your teams: the event team's
 * name, and everyone else on the standing team to invite (account ids; each
 * accepts the event's invitation themselves). Pending invitations to the
 * standing team are not carried over: only people who joined it.
 */
export function eventRegistrationFromTeam(
  t: Pick<StandingTeam, "name" | "owner" | "members">,
  me: string,
): { team: string; invite: string[] } {
  const self = pid(me);
  return {
    team: t.name.slice(0, 80),
    invite: peopleOf(t)
      .filter((p) => p !== self)
      .slice(0, MAX_TEAM),
  };
}
