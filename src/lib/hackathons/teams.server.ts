// Where standing teams live, in the hackathons store (compare-and-swap writes):
//
//   teams/<id>               the team, or a tombstone once deleted (the store
//                            cannot remove a key)
//   teams-by/<account>       ids of the teams an account owns or is on, and
//                            the names of the ones it owns (names are unique
//                            per owner, so a rename or create checks here)
//   teams-invites/<account>  ids of the teams that invited the account
//   teams-email-invites/<sha256(email)>
//                            ids of the teams that invited an address with no
//                            confirmed account yet (only its hash is the key)

import { createHash } from "node:crypto";
import type { DocStore } from "@/lib/records/doc-store.server";
import { userStore } from "@/lib/users/store.server";
import { RuleError, pid } from "./model";
import { notify } from "./notifications.server";
import {
  TEAMS_PER_OWNER,
  TEAM_ID,
  claimPendingInvite,
  dropPerson,
  nameKey,
  roleOf,
  type StandingTeam,
} from "./teams";

const key = (id: string) => `teams/${id}`;
const byKey = (account: string) => `teams-by/${pid(account)}`;
const invitesKey = (account: string) => `teams-invites/${pid(account)}`;
const emailInvitesKey = (email: string) =>
  `teams-email-invites/${createHash("sha256").update(email.trim().toLowerCase()).digest("hex")}`;

interface TeamsBy {
  ids: string[];
  /** Owned teams by name key (nameKey): the uniqueness check. */
  names?: Record<string, string>;
}
interface Ids {
  ids: string[];
}
interface Tombstone {
  id?: undefined;
  deletedAt: number;
}
const live = (raw: StandingTeam | Tombstone | null): StandingTeam | null =>
  raw && "owner" in raw ? raw : null;

const taken = (name: string) =>
  new RuleError(409, `You already have a team called ${name.trim()}. Pick another name.`);

export async function readTeam(store: DocStore, id: string): Promise<StandingTeam | null> {
  if (!TEAM_ID.test(id)) return null;
  return live(await store.get<StandingTeam | Tombstone>(key(id)));
}

/** Save a new team: claim its name among the owner's, then write it. */
export async function insertTeam(store: DocStore, t: StandingTeam): Promise<StandingTeam> {
  await store.update<TeamsBy>(byKey(t.owner), (cur) => {
    const names = { ...(cur?.names ?? {}) };
    const owned = Object.values(names);
    if (owned.length >= TEAMS_PER_OWNER)
      throw new RuleError(409, `An account can own at most ${TEAMS_PER_OWNER} teams.`);
    const k = nameKey(t.name);
    if (names[k] && names[k] !== t.id) throw taken(t.name);
    names[k] = t.id;
    return { ids: [t.id, ...(cur?.ids ?? []).filter((x) => x !== t.id)], names };
  });
  const saved = await store.update<StandingTeam | Tombstone>(key(t.id), (cur) => {
    if (cur) throw new RuleError(409, "A team with that id already exists.");
    return t;
  });
  return saved as StandingTeam;
}

/** Change a team; the change may throw to refuse. Keeps the owner's names
 *  and each person's list of teams and invitations in step. */
export async function changeTeam(
  store: DocStore,
  id: string,
  change: (t: StandingTeam) => StandingTeam,
): Promise<{ before: StandingTeam; after: StandingTeam }> {
  if (!TEAM_ID.test(id)) throw new RuleError(404, "No such team.");
  const current = await readTeam(store, id);
  if (!current) throw new RuleError(404, "No such team.");
  // A rename claims the new name first, so two teams can never share one.
  const preview = change(current);
  if (nameKey(preview.name) !== nameKey(current.name)) {
    await store.update<TeamsBy>(byKey(current.owner), (cur) => {
      const names = { ...(cur?.names ?? {}) };
      const k = nameKey(preview.name);
      if (names[k] && names[k] !== id) throw taken(preview.name);
      names[k] = id;
      return { ids: cur?.ids ?? [id], names };
    });
  }
  let before = current;
  const after = (await store.update<StandingTeam | Tombstone>(key(id), (raw) => {
    const cur = live(raw);
    if (!cur) throw new RuleError(404, "No such team.");
    before = cur;
    return change(cur);
  })) as StandingTeam;
  if (nameKey(before.name) !== nameKey(after.name)) {
    await store
      .update<TeamsBy>(byKey(after.owner), (cur) => {
        const names = { ...(cur?.names ?? {}) };
        if (names[nameKey(before.name)] === id) delete names[nameKey(before.name)];
        names[nameKey(after.name)] = id;
        return { ids: cur?.ids ?? [id], names };
      })
      .catch((err) => console.error("teams: names:", err));
  }
  await syncLists(store, before, after);
  return { before, after };
}

/** Who lists the team: members added and removed, invitations made and
 *  answered. A failed list write never fails the change (lists are read
 *  against the team itself). */
async function syncLists(store: DocStore, before: StandingTeam | null, after: StandingTeam | null) {
  const id = (after ?? before)!.id;
  const wasOn = new Set(before ? before.members : []);
  const isOn = new Set(after ? after.members : []);
  for (const m of new Set([...wasOn, ...isOn])) {
    if (wasOn.has(m) === isOn.has(m)) continue;
    await store
      .update<TeamsBy>(byKey(m), (cur) => {
        const ids = (cur?.ids ?? []).filter((x) => x !== id);
        return { ...(cur ?? {}), ids: isOn.has(m) ? [id, ...ids] : ids };
      })
      .catch((err) => console.error("teams: list:", err));
  }
  const wasInvited = new Set(before?.invited ?? []);
  const isInvited = new Set(after?.invited ?? []);
  for (const m of new Set([...wasInvited, ...isInvited])) {
    if (wasInvited.has(m) === isInvited.has(m)) continue;
    await store
      .update<Ids>(invitesKey(m), (cur) => {
        const ids = (cur?.ids ?? []).filter((x) => x !== id);
        return { ids: isInvited.has(m) ? [id, ...ids].slice(0, 100) : ids };
      })
      .catch((err) => console.error("teams: invites:", err));
  }
  const wasWaiting = new Set((before?.pendingEmails ?? []).map((w) => w.email));
  const isWaiting = new Set((after?.pendingEmails ?? []).map((w) => w.email));
  for (const e of new Set([...wasWaiting, ...isWaiting])) {
    if (wasWaiting.has(e) === isWaiting.has(e)) continue;
    await store
      .update<Ids>(emailInvitesKey(e), (cur) => {
        const ids = (cur?.ids ?? []).filter((x) => x !== id);
        return { ids: isWaiting.has(e) ? [id, ...ids].slice(0, 100) : ids };
      })
      .catch((err) => console.error("teams: email invites:", err));
  }
}

/**
 * Someone just confirmed an account with `email`: the invitations teams made
 * to that address while it had no account become theirs (each still accepts
 * or declines), and they are told about each. Never throws: confirming the
 * account must not fail because of a team.
 */
export async function claimEmailInvites(
  store: DocStore,
  account: { id: string; email: string },
  now = Date.now(),
): Promise<StandingTeam[]> {
  const claimed: StandingTeam[] = [];
  try {
    const key = emailInvitesKey(account.email);
    const ids = (await store.get<Ids>(key))?.ids ?? [];
    if (!ids.length) return claimed;
    const me = pid(account.id);
    for (const id of ids) {
      try {
        const { before, after } = await changeTeam(store, id, (t) =>
          claimPendingInvite(t, account.email, me, now),
        );
        if (after.invited.includes(me) && !before.invited.includes(me)) claimed.push(after);
      } catch (err) {
        if (!(err instanceof RuleError && err.status === 404))
          console.error("teams: claiming an invitation:", err);
      }
    }
    await store.update<Ids>(key, () => ({ ids: [] }));
    const users = await userStore();
    for (const t of claimed) {
      const owner = await users?.byId(t.owner).catch(() => null);
      await notify(
        store,
        [me],
        {
          kind: "team-invite",
          text: `${owner?.name ?? "A team owner"} invited you to join the team ${t.name} as ${roleOf(t, me)}`,
          link: { to: "team", id: t.id },
          actor: t.owner,
        },
        now,
      );
    }
  } catch (err) {
    console.error("teams: claiming invitations:", err);
  }
  return claimed;
}

/** Delete a team: a tombstone, off everyone's lists, its name freed. */
export async function deleteTeam(store: DocStore, t: StandingTeam, now = Date.now()) {
  await store.update<StandingTeam | Tombstone>(key(t.id), () => ({ deletedAt: now }));
  await store.update<TeamsBy>(byKey(t.owner), (cur) => {
    const names = { ...(cur?.names ?? {}) };
    for (const [k, v] of Object.entries(names)) if (v === t.id) delete names[k];
    return { ids: (cur?.ids ?? []).filter((x) => x !== t.id), names };
  });
  await syncLists(store, t, null);
}

async function readAll(store: DocStore, ids: string[]): Promise<StandingTeam[]> {
  const list = await Promise.all([...new Set(ids)].map((id) => readTeam(store, id)));
  return list.filter((t): t is StandingTeam => !!t);
}

/** The teams an account owns or is on, newest change first. */
export async function teamsOf(store: DocStore, account: string): Promise<StandingTeam[]> {
  const me = pid(account);
  const ids = (await store.get<TeamsBy>(byKey(me)))?.ids ?? [];
  return (await readAll(store, ids))
    .filter((t) => t.owner === me || t.members.includes(me))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Teams that invited the account and that it has not answered. */
export async function teamInvitesOf(store: DocStore, account: string): Promise<StandingTeam[]> {
  const me = pid(account);
  const ids = (await store.get<Ids>(invitesKey(me)))?.ids ?? [];
  return (await readAll(store, ids)).filter((t) => t.invited.includes(me));
}

/**
 * An account is being deleted (account-deletion.server.ts): the teams it owns
 * are deleted (their members simply lose them), it leaves the teams it is on,
 * its open invitations are dropped (with its roles on them), and its lists are
 * emptied. Logos it uploaded are deleted with its other uploads. Idempotent.
 */
export async function forgetTeams(store: DocStore, account: string, now = Date.now()) {
  const me = pid(account);
  for (const t of await teamsOf(store, me)) {
    if (t.owner === me) await deleteTeam(store, t, now);
    else
      await changeTeam(store, t.id, (cur) => dropPerson(cur, me, now)).catch((err) => {
        if (!(err instanceof RuleError && err.status === 404)) throw err;
      });
  }
  for (const t of await teamInvitesOf(store, me))
    await changeTeam(store, t.id, (cur) => dropPerson(cur, me, now)).catch((err) => {
      if (!(err instanceof RuleError && err.status === 404)) throw err;
    });
  await store.update<TeamsBy>(byKey(me), () => ({ ids: [], names: {} }));
  await store.update<Ids>(invitesKey(me), () => ({ ids: [] }));
}
