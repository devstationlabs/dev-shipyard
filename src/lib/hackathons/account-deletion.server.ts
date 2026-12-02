// What deleting a DevStation Hackathons account does to its hackathon data.
// The account record itself is tombstoned afterwards by UserStore.remove().
// Everything here is idempotent: if a step fails, the person (still signed
// in, since the account goes last) can try again and it carries on.
//
// Removed:
//   - projects the account owns (tombstoned, as "delete project" does), with
//     their uploaded screenshots, their builds in featured hackathons and
//     their open invitations
//   - every image the account uploaded (tombstoned: GET answers 404),
//     standing-team logos included; an image of theirs on a teammate's
//     project is also taken off that project
//   - its place on other people's projects (as a member or an invitee)
//   - its hosted-hackathon entries, where the event's rules would let the
//     person withdraw: see below
//   - its host applications (they hold an email and a name) and approved-host
//     status
//   - standing teams (teams.ts): the ones it owns are deleted (their members
//     simply lose them), it leaves the ones it is on, and invitations to it
//     are dropped
//   - its lists: projects-by, projects-invites, events-by, images-by,
//     teams-by, teams-invites
//
// Kept, with nothing that names the person (the account id they carry now
// resolves to "Deleted user"):
//   - hosted-hackathon entries that have been judged or decided: a submission
//     after the event's deadline, after winners were published, or one that
//     won a prize or had a bounty claim accepted. Removing it would delete
//     judges' scores, winners and payouts, which are other people's records.
//     Its pitch and "looking for teammates" are cleared; the submission, the
//     team and the linked payout wallet stay, so prizes can still be paid and
//     on-chain checks still hold. Likewise a teammate on such an entry stays
//     on its team.
//   - comments they wrote, shown under "Deleted user" (finding them would
//     mean reading every project's comments; the author link goes nowhere)
//   - likes they gave: counts only, never shown per person
//   - events they organise alongside others, and draft events; a published
//     event they are the ONLY organiser of blocks the deletion (see
//     deletionBlocker), so its builders are never left without an organiser
//   - judges' scores they gave on other people's entries

import { forgetNotifications } from "./notifications.server";
import { forgetTeams, teamsOf } from "./teams.server";
import { UNCHANGED, type DocStore } from "@/lib/records/doc-store.server";
import { featuredById } from "./featured";
import type { HostRequest } from "./hosting";
import {
  RuleError,
  forgetSubmission,
  isOrganiser,
  leaveTeam,
  pid,
  type Entry,
  type HackEvent,
} from "./model";
import {
  forgetUploads,
  imageIdOf,
  readImage,
  tombstoneImage,
  uploadsOf,
} from "./project-images.server";
import { removeProject } from "./project-removal.server";
import { leaveProject, projectImageUrls, unlinkSubmission, type Project } from "./projects";
import { changeProject, eventsOf, invitesOf, projectsOf, readProject } from "./projects.server";
import {
  changeEvent,
  listSummaries,
  readEntries,
  readEvent,
  releaseContract,
  updateEntry,
} from "./store.server";

const log = (what: string) => (err: unknown) => console.error(`account deletion: ${what}:`, err);

/** A project that went away meanwhile needs nothing more done to it. */
const unlessGone = (err: unknown) => {
  if (err instanceof RuleError && err.status === 404) return;
  throw err;
};

/** Why the account cannot be deleted yet, or null. */
export async function deletionBlocker(store: DocStore, account: string): Promise<string | null> {
  const me = pid(account);
  for (const s of await listSummaries(store)) {
    if (!s.published || !isOrganiser(s, me)) continue;
    const e = await readEvent(store, s.id);
    if (!e || !e.published || !isOrganiser(e, me)) continue;
    const others = [e.createdBy, ...e.organisers].filter((x) => x && x !== me);
    if (!others.length)
      return `You are the only organiser of ${e.title}. Add another organiser to it first, so its builders still have one.`;
  }
  return null;
}

/** Whether an entry's submission has been judged or decided, so it stays. */
function settled(e: HackEvent, entry: Entry | null | undefined, now: number): boolean {
  const sub = entry?.submission;
  if (!sub) return false;
  return (
    now >= e.deadline ||
    !!e.winnersPublishedAt ||
    e.winners.some((w) => w.submissionId === sub.id) ||
    e.claims[sub.id]?.status === "accepted"
  );
}

async function leaveHostedEvent(store: DocStore, e: HackEvent, me: string, now: number) {
  const entries = await readEntries(store, e.id);
  const mine = entries[me] ?? null;

  // Other entrants' teams: drop the invitation, and the membership unless
  // that team's entry is settled (then the person stays on it, anonymous).
  for (const other of Object.values(entries)) {
    if (other.id === me) continue;
    const invited = other.team.invited.includes(me);
    const accepted = other.team.accepted.includes(me);
    if (!invited && !accepted) continue;
    if (accepted && settled(e, other, now)) continue;
    await updateEntry(store, e.id, other.id, e.maxEntries, (cur) =>
      cur ? leaveTeam(null, cur, me).captain : null,
    );
  }
  if (!mine) return;

  const captain = mine.memberOf ? entries[mine.memberOf] : null;
  const onSettledTeam = !!captain && captain.team.accepted.includes(me) && settled(e, captain, now);
  if (settled(e, mine, now) || onSettledTeam) {
    // Kept for the record; nothing about the person beyond the payout wallet.
    await updateEntry(store, e.id, me, e.maxEntries, (cur) => {
      if (!cur) return null;
      const { pitch: _pitch, ...rest } = cur;
      return { ...rest, seeking: false };
    });
    return;
  }

  // Removable, as withdrawing and leaving would be.
  for (const m of mine.team.accepted) {
    await updateEntry(store, e.id, m, e.maxEntries, (cur) =>
      cur && cur.memberOf === me ? { ...cur, memberOf: null } : cur,
    ).catch(log("teammate's entry"));
  }
  await updateEntry(store, e.id, me, e.maxEntries, () => null);
  const sub = mine.submission;
  if (!sub) return;
  await releaseContract(store, e.id, sub.chainId, sub.contract, me).catch(log("contract"));
  if (e.winners.some((w) => w.submissionId === sub.id) || e.claims[sub.id] || e.statuses?.[sub.id])
    await changeEvent(store, e.id, (cur) => forgetSubmission(cur, sub.id, now));
  if (sub.projectId)
    await changeProject(store, sub.projectId, (p) => unlinkSubmission(p, e.id)).catch(
      () => undefined, // the project may be gone already
    );
}

async function leaveProjects(store: DocStore, me: string, now: number): Promise<Project[]> {
  const mine = await projectsOf(store, me);
  const owned = mine.filter((p) => p.owner === me);
  // Teams of other people's projects, and invitations still open.
  for (const p of mine.filter((x) => x.owner !== me))
    await changeProject(store, p.id, (cur) => leaveProject(cur, me, now)).catch(unlessGone);
  for (const p of await invitesOf(store, me))
    await changeProject(store, p.id, (cur) => ({
      ...cur,
      invited: cur.invited.filter((x) => x !== me),
    })).catch(unlessGone);
  return owned;
}

/** Tombstone every image `me` uploaded that can be found: from their upload
 *  list (every upload is indexed, pages included), from projects they own or
 *  are on (screenshots and descriptions), and the logos of standing teams
 *  they own or are on (`logos`). One on someone else's project is also taken
 *  off it. */
async function deleteUploads(
  store: DocStore,
  me: string,
  projects: Project[],
  logos: string[],
  now: number,
) {
  const ids = new Set(await uploadsOf(store, me));
  for (const url of logos) {
    const id = imageIdOf(url);
    if (id) ids.add(id);
  }
  const where = new Map<string, Project>();
  for (const p of projects)
    for (const url of projectImageUrls(p)) {
      const id = imageIdOf(url);
      if (id) {
        ids.add(id);
        if (p.owner !== me && p.images.includes(url)) where.set(id, p);
      }
    }
  for (const id of ids) {
    const img = await readImage(id).catch(() => null);
    if (!img || img.by !== me) continue;
    await tombstoneImage(id, img, now);
    const p = where.get(id);
    const url = `/api/project-images?id=${id}`;
    if (p)
      await changeProject(store, p.id, (cur) => ({
        ...cur,
        images: cur.images.filter((x) => x !== url),
      })).catch(unlessGone);
  }
  await forgetUploads(store, me);
}

async function forgetHosting(store: DocStore, me: string) {
  const index = (await store.get<{ ids: string[] }>("hosts/requests")) ?? { ids: [] };
  const ref = await store.get<{ id: string }>(`hosts/by-user/${me}`);
  const ids = new Set([...index.ids, ...(ref ? [ref.id] : [])]);
  const theirs: string[] = [];
  for (const id of ids) {
    const r = await store.get<HostRequest>(`hosts/request/${id}`);
    if (r?.userId === me) theirs.push(id);
  }
  for (const id of theirs)
    await store.update<Partial<HostRequest> & { deletedAt?: number }>(
      `hosts/request/${id}`,
      (cur) => ({ id, userId: me, status: cur?.status, deletedAt: Date.now() }),
    );
  if (theirs.length)
    await store.update<{ ids: string[] }>("hosts/requests", (cur) => ({
      ids: (cur?.ids ?? []).filter((x) => !theirs.includes(x)),
    }));
  await store.updateIf<Record<string, unknown>>("hosts/approved", (cur) => {
    if (!cur?.[me]) return UNCHANGED;
    const next = { ...cur };
    delete next[me];
    return next;
  });
}

/**
 * Remove an account's hackathon data (see the top of this file). Call
 * deletionBlocker first. Throws if a step fails; running it again carries on.
 */
export async function deleteAccountData(
  store: DocStore,
  account: string,
  now: number,
): Promise<void> {
  const me = pid(account);

  // Hosted hackathons: every event the account took part in. The event list
  // is read too, for entries made before events-by was kept.
  const eventIds = [
    ...new Set([...(await eventsOf(store, me)), ...(await listSummaries(store)).map((s) => s.id)]),
  ].filter((id) => !featuredById(id));
  // Read in parallel (a few at a time) to find the events that name the
  // account; change those one by one.
  const involved: HackEvent[] = [];
  for (let i = 0; i < eventIds.length; i += 8) {
    const batch = await Promise.all(
      eventIds.slice(i, i + 8).map(async (id) => {
        const e = await readEvent(store, id);
        if (!e || e.external) return null;
        const entries = Object.values(await readEntries(store, id));
        const named = entries.some(
          (x) => x.id === me || x.team.invited.includes(me) || x.team.accepted.includes(me),
        );
        return named ? e : null;
      }),
    );
    involved.push(...batch.filter((e): e is HackEvent => !!e));
  }
  for (const e of involved) await leaveHostedEvent(store, e, me, now);

  // Projects: leave other people's, then delete owned ones with what hangs
  // off them. Uploads are found while the projects are still readable.
  const all = await projectsOf(store, me);
  const logos = (await teamsOf(store, me)).map((t) => t.logo ?? "").filter(Boolean);
  await deleteUploads(store, me, all, logos, now);
  const owned = await leaveProjects(store, me, now);
  for (const p of owned) {
    const fresh = await readProject(store, p.id);
    if (fresh) await removeProject(store, fresh, me, now);
  }

  await forgetHosting(store, me);
  await forgetTeams(store, me, now);
  await forgetNotifications(store, me).catch(() => undefined);
  for (const key of [`projects-by/${me}`, `projects-invites/${me}`, `events-by/${me}`])
    await store.updateIf<{ ids: string[] }>(key, (cur) =>
      cur?.ids.length ? { ids: [] } : UNCHANGED,
    );
}
