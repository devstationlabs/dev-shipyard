// Standing teams: a group of builders that belongs to an account and outlives
// any one hackathon or project ("Orbit Labs", the same four people every
// time). A team is a name, a short bio, an avatar colour and an optional logo
// (an image uploaded to DevStation), its owner, the members who accepted an
// invitation while signed in, the invitations still open, and each person's
// role on the team ("Designer", "Smart contract engineer").
//
// A standing team only fills things in: registering for a hosted hackathon as
// one of your teams pre-fills the event team's name and invites its members
// through the event's own invitations (each still accepts for the event
// themselves), and a new project can invite them the same way. Event entries
// and project teams keep their own teams exactly as before.
//
// Who may do what:
//   owner     renames it, sets its logo, invites people (by email, each with
//             a role), changes anyone's role (their own too), removes
//             members and cancels invitations, deletes the team
//   members   see who is on it and who is invited by account, with their
//             roles; leave
//   invitee   sees the team and their own invitation (and its role); joins,
//             keeping that role, or declines
//   anyone    sees its name, bio, logo, members and their roles (never the
//             invitations or theirs)
//
// Emails. Nobody is ever shown an address looked up from an account: the
// only address a team holds is one its owner typed to invite someone, and
// only the owner sees it again (for an invitation, and for that person once
// they joined, so "Register as a team" can fill it in). An invitation by
// email looks the same to the owner whether or not the address has an
// account: it is listed by the typed address until it is accepted. An address
// with no confirmed account yet waits on the team (pendingEmails) and becomes
// an invitation when someone confirms an account with it (teams.server.ts).
//
// Everything here is pure; teams.server.ts stores it and api/teams applies
// these functions with compare-and-swap.

import { z } from "zod";
import { MAX_TEAM, RuleError, pid } from "./model";
import { UPLOADED_IMAGE } from "./projects";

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
  /** An image uploaded to DevStation (api/project-images), or "" for none.
   *  Left out, a change keeps the logo the team has. */
  logo: z
    .union([
      z
        .string()
        .trim()
        .regex(UPLOADED_IMAGE, "Upload the logo here: links to images elsewhere are not used"),
      z.literal(""),
    ])
    .optional(),
});
export type TeamInput = z.output<typeof teamInputSchema>;

// --- roles ----------------------------------------------------------------------------

export const TEAM_ROLE_MAX = 40;
/** The roles the invite form offers; any other is typed in ("Other"). */
export const TEAM_ROLES = [
  "Developer",
  "Smart contract engineer",
  "Frontend",
  "Designer",
  "Product",
  "Marketing",
  "Community",
] as const;
/** The owner's role until they change it. */
export const OWNER_ROLE = "Lead";
/** Shown for someone with no role recorded (teams made before roles). */
export const DEFAULT_ROLE = "Member";

export const teamRoleSchema = z
  .string()
  .transform((r) => r.replace(/\s+/g, " ").trim())
  .pipe(
    z
      .string()
      .min(1, "Give each person a role")
      .max(TEAM_ROLE_MAX, `Keep a role to ${TEAM_ROLE_MAX} characters`),
  );

export interface StandingTeam extends Omit<TeamInput, "logo"> {
  id: string;
  /** An uploaded image's address, or "" (absent on teams made before logos). */
  logo?: string;
  owner: string;
  /** Accepted while signed in (account ids), the owner not included. */
  members: string[];
  /** Invited and not answered yet (account ids). */
  invited: string[];
  /** Each person's role by account id: the owner, members and invitations.
   *  Absent on teams made before roles; a missing entry reads as
   *  DEFAULT_ROLE (OWNER_ROLE for the owner). */
  roles?: Record<string, string>;
  /** For people invited by email, the address the owner typed, by account
   *  id (kept once they join, dropped when they leave). Never an address
   *  looked up from an account. The owner's eyes only. */
  inviteEmails?: Record<string, string>;
  /** Invitations by email to addresses with no confirmed account yet. */
  pendingEmails?: PendingEmailInvite[];
  createdAt: number;
  updatedAt: number;
}

/** An invitation to an address with no confirmed account yet: it becomes an
 *  ordinary invitation when someone confirms an account with that address. */
export interface PendingEmailInvite {
  /** As the owner typed it, trimmed and lower-cased. */
  email: string;
  role: string;
  at: number;
}

/** The handle the owner's page uses for an invitation by email (to change
 *  its role or cancel it): the same whether or not the address has an
 *  account, and it says nothing about one. Not a secret: the owner typed the
 *  address. */
export function emailInviteKey(email: string): string {
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  for (const ch of email.trim().toLowerCase()) {
    const c = ch.codePointAt(0)!;
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
    b = (b ^ (b >>> 13)) >>> 0;
  }
  return `e-${a.toString(36)}${b.toString(36)}`;
}
const isEmailKey = (who: string) => /^e-[a-z0-9]{2,30}$/.test(who);

/** Someone's role on the team, with the fallbacks for older teams. */
export function roleOf(t: Pick<StandingTeam, "owner" | "roles">, who: string): string {
  const p = pid(who);
  return t.roles?.[p] || (p === t.owner ? OWNER_ROLE : DEFAULT_ROLE);
}

function checkRole(raw: string): string {
  const r = teamRoleSchema.safeParse(raw);
  if (!r.success) throw new RuleError(400, r.error.issues[0]?.message ?? "Give each person a role");
  return r.data;
}

/** Take `who` off the team altogether: membership, invitation and role. */
export function dropPerson(t: StandingTeam, who: string, now: number): StandingTeam {
  const p = pid(who);
  const out: StandingTeam = {
    ...t,
    members: t.members.filter((m) => m !== p),
    invited: t.invited.filter((m) => m !== p),
    updatedAt: now,
  };
  if (t.roles) out.roles = Object.fromEntries(Object.entries(t.roles).filter(([k]) => k !== p));
  if (t.inviteEmails)
    out.inviteEmails = Object.fromEntries(Object.entries(t.inviteEmails).filter(([k]) => k !== p));
  return out;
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
  const owner = pid(by);
  return {
    ...input,
    name: input.name.replace(/\s+/g, " "),
    logo: input.logo ?? "",
    id,
    owner,
    members: [],
    invited: [],
    roles: { [owner]: OWNER_ROLE },
    createdAt: now,
    updatedAt: now,
  };
}

const isOwner = (t: StandingTeam, by: string) => t.owner === pid(by);

export function editTeam(t: StandingTeam, by: string, input: TeamInput, now: number): StandingTeam {
  if (!isOwner(t, by)) throw new RuleError(403, "Only the team's owner can change it.");
  return {
    ...t,
    ...input,
    name: input.name.replace(/\s+/g, " "),
    logo: input.logo ?? t.logo ?? "",
    updatedAt: now,
  };
}

/** Someone to invite: an account id and their role on the team, and the
 *  address the owner typed when the invitation was made by email. */
export interface TeamInvite {
  id: string;
  role: string;
  email?: string;
}

/** Invite more people (account ids), each with a role, and addresses with
 *  no confirmed account yet (`pending`). Those already on the team or
 *  invited are skipped (setTeamRole changes a role); the owner cannot invite
 *  themselves. Someone named twice gets the first role. */
export function inviteToTeam(
  t: StandingTeam,
  by: string,
  invites: TeamInvite[],
  now: number,
  pending: Array<{ email: string; role: string }> = [],
): StandingTeam {
  if (!isOwner(t, by)) throw new RuleError(403, "Only the team's owner invites people.");
  const fresh = new Map<string, string>();
  const typed: Record<string, string> = {};
  for (const { id, role, email } of invites) {
    const p = pid(id);
    const r = checkRole(role);
    if (p === t.owner || t.members.includes(p) || t.invited.includes(p) || fresh.has(p)) continue;
    fresh.set(p, r);
    if (email) typed[p] = email.trim().toLowerCase();
  }
  const waiting = [...(t.pendingEmails ?? [])];
  for (const { email, role } of pending) {
    const e = email.trim().toLowerCase();
    const r = checkRole(role);
    if (waiting.some((w) => w.email === e)) continue;
    waiting.push({ email: e, role: r, at: now });
  }
  const added = waiting.length - (t.pendingEmails?.length ?? 0);
  if (!fresh.size && !added) return t;
  const invited = [...t.invited, ...fresh.keys()];
  if (t.members.length + invited.length + waiting.length > TEAM_SIZE_MAX)
    throw new RuleError(
      400,
      `A team has at most ${TEAM_SIZE_MAX} people besides its owner, invitations included.`,
    );
  const out: StandingTeam = {
    ...t,
    invited,
    roles: { ...t.roles, ...Object.fromEntries(fresh) },
    updatedAt: now,
  };
  if (Object.keys(typed).length) out.inviteEmails = { ...t.inviteEmails, ...typed };
  if (added) out.pendingEmails = waiting;
  return out;
}

/** Someone confirmed an account with an address the team invited while it
 *  had none: the waiting invitation becomes theirs, with its role. */
export function claimPendingInvite(
  t: StandingTeam,
  email: string,
  account: string,
  now: number,
): StandingTeam {
  const e = email.trim().toLowerCase();
  const waiting = t.pendingEmails?.find((w) => w.email === e);
  if (!waiting) return t;
  const p = pid(account);
  const out: StandingTeam = {
    ...t,
    pendingEmails: (t.pendingEmails ?? []).filter((w) => w.email !== e),
    updatedAt: now,
  };
  if (p === t.owner || t.members.includes(p) || t.invited.includes(p)) return out;
  return {
    ...out,
    invited: [...t.invited, p],
    roles: { ...t.roles, [p]: waiting.role },
    inviteEmails: { ...t.inviteEmails, [p]: e },
  };
}

/** The invitation by email that `key` (emailInviteKey) names: an account's
 *  invitation, or one still waiting for an account. */
function byEmailKey(t: StandingTeam, key: string) {
  const id = t.invited.find(
    (m) => t.inviteEmails?.[m] && emailInviteKey(t.inviteEmails[m]) === key,
  );
  const waiting = t.pendingEmails?.find((w) => emailInviteKey(w.email) === key);
  return { id, waiting };
}

/** Joining keeps the role the invitation gave. */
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
  return dropPerson(t, me, now);
}

export function leaveStandingTeam(t: StandingTeam, by: string, now: number): StandingTeam {
  const me = pid(by);
  if (me === t.owner) throw new RuleError(409, "The owner cannot leave; delete the team instead.");
  if (!t.members.includes(me)) throw new RuleError(404, "You are not on this team.");
  return dropPerson(t, me, now);
}

/** The owner takes someone off the team, or cancels their invitation. */
export function removeFromTeam(
  t: StandingTeam,
  by: string,
  who: string,
  now: number,
): StandingTeam {
  if (!isOwner(t, by)) throw new RuleError(403, "Only the team's owner removes people.");
  if (isEmailKey(who)) {
    const { id, waiting } = byEmailKey(t, who);
    if (id) return dropPerson(t, id, now);
    if (!waiting) throw new RuleError(404, "There is no such invitation.");
    return { ...t, pendingEmails: t.pendingEmails!.filter((w) => w !== waiting), updatedAt: now };
  }
  const p = pid(who);
  if (p === t.owner) throw new RuleError(409, "The owner cannot be removed; delete the team.");
  if (!t.members.includes(p) && !t.invited.includes(p))
    throw new RuleError(404, "They are not on this team.");
  return dropPerson(t, p, now);
}

/** The owner sets someone's role: their own, a member's or an invitation's. */
export function setTeamRole(
  t: StandingTeam,
  by: string,
  who: string,
  role: string,
  now: number,
): StandingTeam {
  if (!isOwner(t, by)) throw new RuleError(403, "Only the team's owner changes roles.");
  if (isEmailKey(who)) {
    const { id, waiting } = byEmailKey(t, who);
    if (id) return setTeamRole(t, by, id, role, now);
    if (!waiting) throw new RuleError(404, "There is no such invitation.");
    const r = checkRole(role);
    if (waiting.role === r) return t;
    return {
      ...t,
      pendingEmails: t.pendingEmails!.map((w) => (w === waiting ? { ...w, role: r } : w)),
      updatedAt: now,
    };
  }
  const p = pid(who);
  if (p !== t.owner && !t.members.includes(p) && !t.invited.includes(p))
    throw new RuleError(404, "They are not on this team.");
  const r = checkRole(role);
  if (t.roles?.[p] === r) return t;
  return { ...t, roles: { ...t.roles, [p]: r }, updatedAt: now };
}

export function mayDeleteTeam(t: StandingTeam, by: string) {
  if (!isOwner(t, by)) throw new RuleError(403, "Only the team's owner can delete it.");
}

/** What a team's page shows to `viewer`. Invitations are for the team only:
 *  an invitee sees their own, a stranger none, and invitations by email the
 *  owner only, by the address they typed (`emailInvites`, the same whether
 *  or not it has an account; `key` changes its role or cancels it). `emails`
 *  is the address the owner typed for each member who joined by email, for
 *  the owner only: no address is ever looked up for anyone. Roles go with
 *  the people shown. (`role` is the viewer's standing on the team; `roles`
 *  are the people's roles on it, email invitations' by key.) */
export function viewTeam(t: StandingTeam, viewer: string | null) {
  const me = viewer ? pid(viewer) : null;
  const owner = !!me && me === t.owner;
  const member = !!me && t.members.includes(me);
  const invitee = !!me && t.invited.includes(me);
  const inside = owner || member;
  const typed = t.inviteEmails ?? {};
  // Invitations by email are listed by address (owner only), never by account.
  const invited = inside ? t.invited.filter((id) => !typed[id]) : invitee ? [me] : [];
  const emailInvites = owner
    ? [
        ...t.invited
          .filter((id) => typed[id])
          .map((id) => ({ email: typed[id], role: roleOf(t, id) })),
        ...(t.pendingEmails ?? []).map((w) => ({ email: w.email, role: w.role })),
      ]
        .map((x) => ({ key: emailInviteKey(x.email), ...x }))
        .sort((a, b) => a.email.localeCompare(b.email))
    : [];
  const roles: Record<string, string> = Object.fromEntries([
    ...[t.owner, ...t.members, ...invited].map((id) => [id, roleOf(t, id)]),
    ...emailInvites.map((x) => [x.key, x.role]),
  ]);
  return {
    id: t.id,
    name: t.name,
    bio: t.bio,
    color: t.color,
    logo: t.logo ?? "",
    owner: t.owner,
    members: t.members,
    invited,
    emailInvites,
    roles,
    emails: owner
      ? Object.fromEntries(t.members.filter((id) => typed[id]).map((id) => [id, typed[id]]))
      : ({} as Record<string, string>),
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
 * standing team are not carried over: only people who joined it. Roles stay
 * with the standing team.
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
