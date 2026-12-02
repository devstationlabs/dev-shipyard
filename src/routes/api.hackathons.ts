import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import type { Hex } from "viem";
import { currentUser } from "@/lib/users/session.server";
import type { User } from "@/lib/users/model";
import { userStore } from "@/lib/users/store.server";
import { resolvePeople } from "@/lib/hackathons/people.server";
import { adminList, isAdmin } from "@/lib/hackathons/hosting";
import { isApprovedHost } from "@/lib/hackathons/hosting.server";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import {
  CREATE_KEY,
  RuleError,
  acceptInvite,
  createEvent,
  editEvent,
  entryStats,
  eventInputSchema,
  forgetSubmission,
  idForCreate,
  isJudge,
  isOrganiser,
  leaveTeam,
  listItem,
  mayCreate,
  memberOfAnother,
  newId,
  parseAllowList,
  phaseOf,
  recordPayout,
  register,
  registrationInputSchema,
  reviewClaim,
  reviewInputSchema,
  score,
  scoreInputSchema,
  setWinners,
  slugify,
  submissionInputSchema,
  submit,
  teamOf,
  isWallet,
  linkWallet,
  pid,
  teamWallets,
  viewFor,
  withLiveTeam,
  winnersInputSchema,
  withdraw,
  setSeeking,
  setEntriesVisibility,
  setBuildStatus,
  statusInputSchema,
  buildStatus,
  postUpdate,
  deleteUpdate,
  updateInputSchema,
  type Entries,
  type Entry,
  type HackEvent,
} from "@/lib/hackathons/model";
import {
  changeEvent,
  hackathonStore,
  holdContract,
  insertEvent,
  listSummaries,
  putSummary,
  readEntries,
  readEvent,
  readProof,
  releaseContract,
  reservePayoutTx,
  saveProof,
  updateEntry,
} from "@/lib/hackathons/store.server";
import type { DocStore } from "@/lib/records/doc-store.server";
import { invalidatePublicBuilds } from "@/lib/hackathons/public-builds.server";
import { inChunks } from "@/lib/hackathons/retry.server";
import { linkSubmission, maySubmit, unlinkSubmission } from "@/lib/hackathons/projects";
import { changeProject, eventsOf, noteEvent, readProject } from "@/lib/hackathons/projects.server";
import { broadcast, notify, postToEvent } from "@/lib/hackathons/notifications.server";
import { inviteText, shortlistedText, teamLabel, wonText } from "@/lib/hackathons/notifications";

// Hackathons and bounties (lib/hackathons/model.ts has the rules).
//
// GET  /api/hackathons                       -> { events, canCreate, viewer }
// GET  /api/hackathons?id=…                  -> { event, canCreate, viewer }
// GET  /api/hackathons?id=…&proof=<entry id> -> { proof }   judges only, one
//                                               entry per request
// POST /api/hackathons { action, … }         -> { event }   signed-in account only
//   { action: "entries-visibility", id, public }   organisers show every
//                                                  entry, or keep them private
//   { action: "status", id, status: { submissionId, status } }
//                                                  organisers shortlist a build
//                                                  or put it back to submitted
//
// The actor is always the DevStation Hackathons account signed in with its
// email and password (an httpOnly session cookie, see /api/auth), never one
// named in the body. Its linked wallet, if any, is the one prizes are paid to
// and deploys are credited to. Creating events is limited to accounts on
// HACKATHON_ORGANISERS (account id, email or linked wallet).

const HOUR = 60 * 60 * 1000;
const participant = z.string().regex(/^[A-Za-z0-9_:.-]{3,80}$/);

/** Who is acting: the signed-in DevStation Hackathons account (email and
 *  password, email confirmed), never anything named in the body. */
async function actorOf(request: Request): Promise<User | null> {
  const user = await currentUser(request);
  return user?.emailVerified ? user : null;
}

/** The wallet the account pays and is paid with: the one it linked (proved
 *  by a wallet signature, see /api/auth link-wallet), if any. */
function walletOfUser(user: User | null): string | null {
  const w = user?.wallet?.address ?? null;
  return isWallet(w) ? pid(w!) : null;
}

/** Who may create events: DevStation's hackathon admins (HACKATHON_ORGANISERS,
 *  by account id, email or linked wallet) and accounts whose application to
 *  host was approved (see /api/hackathon-hosts). */
async function mayCreateEvents(user: User | null, store: DocStore | null): Promise<boolean> {
  if (!user) return false;
  if (isAdmin(user, adminList(process.env.HACKATHON_ORGANISERS))) return true;
  if (mayCreate(user.id, allowList())) return true;
  return store ? isApprovedHost(store, user.id) : false;
}

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    event: z.unknown(),
    /** Retry key: the same key creates the event once. */
    key: z.string().regex(CREATE_KEY).optional(),
  }),
  z.object({ action: z.literal("update"), id: z.string(), event: z.unknown() }),
  z.object({ action: z.literal("register"), id: z.string(), registration: z.unknown().optional() }),
  z.object({ action: z.literal("submit"), id: z.string(), submission: z.unknown() }),
  z.object({ action: z.literal("withdraw"), id: z.string() }),
  z.object({
    action: z.literal("seeking"),
    id: z.string(),
    seeking: z.boolean(),
    pitch: z.string().trim().max(280).optional(),
  }),
  z.object({ action: z.literal("entries-visibility"), id: z.string(), public: z.boolean() }),
  z.object({ action: z.literal("status"), id: z.string(), status: z.unknown() }),
  z.object({ action: z.literal("post-update"), id: z.string(), update: z.unknown() }),
  z.object({
    action: z.literal("delete-update"),
    id: z.string(),
    updateId: z.string().max(80),
  }),
  z.object({ action: z.literal("join-team"), id: z.string(), captain: participant }),
  z.object({ action: z.literal("leave-team"), id: z.string(), captain: participant.optional() }),
  z.object({ action: z.literal("score"), id: z.string(), score: z.unknown() }),
  z.object({ action: z.literal("review"), id: z.string(), review: z.unknown() }),
  z.object({
    action: z.literal("winners"),
    id: z.string(),
    winners: z.unknown(),
    publish: z.boolean(),
  }),
  z.object({
    action: z.literal("payout"),
    id: z.string(),
    /** The winner row's id (`entry:prize`); network and amount come from it. */
    winner: z.string().min(3).max(130),
    txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  }),
]);

const fail = (status: number, message: string, reason?: string) =>
  Response.json({ ok: false, message, ...(reason ? { reason } : {}) }, { status });
const NO_STORE = () => fail(503, "Hackathon records are not available on this deployment.");

function allowList() {
  return parseAllowList(process.env.HACKATHON_ORGANISERS);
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

async function resolveBody(body: z.output<typeof actionSchema>) {
  const obj = (v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  if (body.action === "create" || body.action === "update") {
    const e = obj(body.event);
    // Judges and organisers (set by approved hosts only) must not quietly
    // lose someone: an address without an account is refused. Teammates'
    // addresses without one are left out without a word (people.server.ts).
    if (e) {
      const strict = { strict: true };
      if ("judges" in e) e.judges = await resolvePeople(e.judges, "judges", strict);
      if ("organisers" in e) e.organisers = await resolvePeople(e.organisers, "organisers", strict);
    }
  }
  if (body.action === "register") {
    const r = obj(body.registration);
    if (r && "invite" in r) r.invite = await resolvePeople(r.invite, "invite");
  }
  if (body.action === "submit") {
    const sub = obj(body.submission);
    if (sub && "members" in sub) sub.members = await resolvePeople(sub.members, "members");
  }
  if (body.action === "join-team" || body.action === "leave-team") {
    if (body.captain) {
      const [id] = (await resolvePeople([body.captain], "captain")) as string[];
      body.captain = id;
    }
  }
  return body;
}

/** A project anyone may see: entries of events whose organisers made them
 *  public, and winning entries once winners are published. */
export interface PublicProject {
  id: string;
  eventId: string;
  eventTitle: string;
  title: string;
  tagline: string;
  track: string;
  team: string;
  /** Entrant and accepted teammates (account ids). */
  people: string[];
  appUrl: string;
  repoUrl: string;
  videoUrl: string;
  chainId: number;
  contract: string;
  submittedAt: number;
  winner: string | null;
  /** The project page it was submitted from, if any. */
  projectId: string;
  /** That project's first screenshot, "" when there is none. */
  image: string;
}

/** The first screenshot of each project these entries were submitted from. */
async function imagesOf(store: DocStore, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))].slice(0, 200);
  const found = await Promise.all(
    unique.map(async (id) => {
      const p = await readProject(store, id);
      return [id, p?.published ? (p.images[0] ?? "") : ""] as const;
    }),
  );
  return new Map(found);
}

const PROJECTS_TTL_MS = 30_000;
/** At most this many of someone's events in "My hackathons", newest first. */
export const MINE_MAX = 100;
let projectsCache: { at: number; list: PublicProject[] } | null = null;

/** Which builds the public sees changed here (a status, the visibility, the
 *  winners): drop this instance's copies of what shows them. Other instances
 *  catch up within their TTL. */
function shownChanged(store: DocStore) {
  projectsCache = null;
  invalidatePublicBuilds(store);
}

async function publicProjects(store: DocStore, now = Date.now()): Promise<PublicProject[]> {
  if (projectsCache && now >= projectsCache.at && now - projectsCache.at < PROJECTS_TTL_MS)
    return projectsCache.list;
  const events = (await listSummaries(store))
    .filter((e) => phaseOf(e, now) !== "draft" && (e.entriesPublic || e.winnersPublishedAt))
    .sort((a, b) => b.deadline - a.deadline)
    .slice(0, 50);
  const read = await inChunks(events, 8, async (summary) => {
    const event = await readEvent(store, summary.id);
    return event ? { event, entries: await readEntries(store, event.id) } : null;
  });
  const list: PublicProject[] = [];
  for (const got of read) {
    if (!got) continue;
    const { event } = got;
    const view = viewFor(event, got.entries, null, now);
    if (!view) continue;
    const images = await imagesOf(
      store,
      view.submissions.map((s) => s.projectId ?? ""),
    );
    for (const s of view.submissions) {
      const won = view.winners.find((w) => w.submissionId === s.id);
      const prize = won ? view.prizes.find((p) => p.id === won.prizeId) : undefined;
      list.push({
        id: s.id,
        eventId: event.id,
        eventTitle: event.title,
        title: s.title,
        tagline: s.tagline,
        track: s.track,
        team: s.team,
        people: [s.entrant, ...s.members].filter(Boolean),
        appUrl: s.appUrl ?? "",
        repoUrl: s.repoUrl ?? "",
        videoUrl: s.videoUrl ?? "",
        chainId: s.chainId,
        contract: s.contract,
        submittedAt: s.at,
        winner: prize?.label ?? (won ? "Winner" : null),
        projectId: s.projectId ?? "",
        image: images.get(s.projectId ?? "") ?? "",
      });
    }
  }
  list.sort((a, b) => Number(!!b.winner) - Number(!!a.winner) || b.submittedAt - a.submittedAt);
  projectsCache = { at: now, list };
  return list;
}

/** Whether `viewer` is registered for an event (an entry of their own, or a
 *  place on another entrant's team), and the status of their build there
 *  (theirs or their team's), null when they have none. */
async function myPart(store: DocStore, id: string, viewer: string) {
  const event = await readEvent(store, id);
  if (!event) return { registered: false, myStatus: null };
  const entries = await readEntries(store, id);
  const me = pid(viewer);
  const captain = memberOfAnother(entries, me);
  const sub = entries[me]?.submission ?? entries[captain ?? ""]?.submission;
  return {
    registered: !!entries[me] || !!captain,
    myStatus: sub ? buildStatus(event, sub) : null,
  };
}

async function mustRead(store: DocStore, id: string): Promise<HackEvent> {
  const e = await readEvent(store, id);
  if (!e) throw new RuleError(404, "No such event.");
  return e;
}

/** The participant whose entry holds this submission. */
function ownerOfSubmission(entries: Entries, submissionId: string): string | null {
  for (const e of Object.values(entries)) if (e.submission?.id === submissionId) return e.id;
  return null;
}

/** Registered people (entries, accepted teammates included: each has their
 *  own entry) and submitted entries: what the list of events shows. */
const countsOf = (entries: Entries) => {
  const list = Object.values(entries);
  return { participants: list.length, entries: list.filter((x) => x.submission).length };
};

// --- notifications (lib/hackathons/notifications.server.ts) --------------------------
// Each is written where the thing happens and never fails the action.

/** People newly invited to a team in this change. */
const newInvites = (before: Entry | null | undefined, after: Entry | null | undefined) =>
  (after?.team.invited ?? []).filter((m) => !(before?.team.invited ?? []).includes(m));

async function tellInvited(
  store: DocStore,
  event: HackEvent,
  actor: User,
  before: Entry | null | undefined,
  after: Entry | null | undefined,
) {
  const invited = newInvites(before, after);
  if (!after || !invited.length) return;
  await notify(store, invited, {
    kind: "team-invite",
    text: inviteText(actor.name, after.team.name, event.title),
    link: { to: "event", id: event.id },
    actor: actor.id,
  });
}

/** A new hackathon, for everyone: once, when it is first published. */
async function announce(store: DocStore, event: HackEvent, actor: User) {
  if (!event.published) return;
  await broadcast(store, {
    kind: "new-hackathon",
    text: `New ${event.kind === "bounty" ? "bounty" : "hackathon"}: ${event.title}`,
    link: { to: "event", id: event.id },
    actor: actor.id,
    key: `new:${event.id}`,
  });
}

async function proofFor(store: DocStore, event: HackEvent, entries: Entries, submissionId: string) {
  const owner = ownerOfSubmission(entries, submissionId);
  const entry = owner ? entries[owner] : null;
  if (!entry?.submission) throw new RuleError(404, "No such entry.");
  if (!entry.submission.contract) throw new RuleError(404, "This entry has no contract to check.");
  const { entryProof, proofBasis, proofComplete, proofTtl } =
    await import("@/lib/hackathons/proof.server");
  // Only linked wallets of the entrant and accepted teammates count.
  const team = teamWallets(entries, entry);
  const basis = proofBasis(entry.submission.chainId, entry.submission.contract, team);
  const kept = await readProof(store, event.id, submissionId);
  const now = Date.now();
  if (kept && kept.basis === basis && now - kept.proof.checkedAt < proofTtl(kept.proof)) {
    return kept.proof;
  }
  const proof = await entryProof(entry.submission.chainId, entry.submission.contract, team, now);
  if (proofComplete(proof)) {
    await saveProof(store, event.id, submissionId, { proof, basis }).catch(() => undefined);
  }
  return proof;
}

export const Route = createFileRoute("/api/hackathons")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const store = await hackathonStore();
        if (!store) return NO_STORE();
        const actor = await actorOf(request);
        const viewer = actor ? pid(actor.id) : null;
        const canCreate = await mayCreateEvents(actor, store);
        const url = new URL(request.url);
        const id = url.searchParams.get("id");
        const proof = url.searchParams.get("proof");
        const limited = proof
          ? !checkRateLimit(`hack:proof:${viewer ?? clientKeyFromRequest(request)}`, 3000, HOUR)
          : !checkRateLimit(`hack:get:${clientKeyFromRequest(request)}`, 600, HOUR);
        if (limited) return fail(429, "Too many requests. Try again later.");

        try {
          if (url.searchParams.has("mine")) {
            if (!viewer) return fail(401, "Sign in to see your hackathons.");
            const ids = new Set(await eventsOf(store, viewer));
            const now = Date.now();
            // The newest MINE_MAX, their entries read a few at a time (each
            // is two reads), not all at once.
            const all = (await listSummaries(store))
              .filter((e) => ids.has(e.id) || isOrganiser(e, viewer))
              .sort((a, b) => b.deadline - a.deadline);
            const events = await inChunks(all.slice(0, MINE_MAX), 8, async (e) => ({
              ...listItem(e, now),
              // Organisers see how many have submitted, private or not.
              ...(isOrganiser(e, viewer) ? { entries: e.entries } : {}),
              organiser: isOrganiser(e, viewer),
              ...(ids.has(e.id)
                ? await myPart(store, e.id, viewer)
                : { registered: false, myStatus: null }),
            }));
            return Response.json(
              { ok: true, events, more: all.length > MINE_MAX, canCreate, viewer },
              { headers: { "cache-control": "no-store" } },
            );
          }
          if (url.searchParams.has("projects")) {
            const by = url.searchParams.get("by");
            const all = await publicProjects(store);
            return Response.json({
              ok: true,
              projects: by ? all.filter((p) => p.people.includes(by)) : all,
            });
          }
          if (id) {
            const event = await readEvent(store, id);
            if (!event) return fail(404, "No such event.");
            const entries = await readEntries(store, id);
            const view = viewFor(event, entries, viewer);
            if (!view) return fail(404, "No such event.");
            if (proof) {
              if (!isJudge(event, viewer)) return fail(403, "Only judges see entry checks.");
              return Response.json({
                ok: true,
                proof: await proofFor(store, event, entries, proof),
              });
            }
            // Keep the list's counts roughly current without a write per view
            // (a failure is logged by putSummary and repaired by listing).
            await putSummary(store, event, countsOf(entries), true).catch(() => undefined);
            const images = await imagesOf(
              store,
              view.submissions.map((s) => s.projectId ?? ""),
            );
            const withImages = {
              ...view,
              submissions: view.submissions.map((s) => ({
                ...s,
                image: images.get(s.projectId ?? "") ?? "",
              })),
            };
            return Response.json({ ok: true, event: withImages, canCreate, viewer });
          }

          const now = Date.now();
          const events = (await listSummaries(store))
            .filter((e) => phaseOf(e, now) !== "draft" || isOrganiser(e, viewer))
            .map((e) => listItem(e, now))
            .sort((a, b) => b.deadline - a.deadline);
          return Response.json({ ok: true, events, canCreate, viewer });
        } catch (error) {
          if (error instanceof RuleError) return fail(error.status, error.message);
          console.error("hackathons:", error);
          return fail(500, "Could not load that. Try again.");
        }
      },

      POST: async ({ request }) => {
        const actor = await actorOf(request);
        if (!actor) return fail(401, "Sign in to DevStation Hackathons first.", "no_account");
        const me = pid(actor.id);
        const myWallet = walletOfUser(actor);
        if (
          !checkRateLimit(`hack:post:${me}`, 120, HOUR) ||
          !checkRateLimit(`hack:post-ip:${clientKeyFromRequest(request)}`, 300, HOUR)
        ) {
          return fail(429, "Too many changes. Try again later.");
        }
        const store = await hackathonStore();
        if (!store) return NO_STORE();
        const now = Date.now();
        try {
          const body = await resolveBody(
            parse(actionSchema, await request.json().catch(() => null)),
          );
          const answer = (event: HackEvent, entries: Entries) =>
            Response.json({ ok: true, event: viewFor(event, entries, me, now) });

          if (body.action === "create") {
            if (!(await mayCreateEvents(actor, store))) {
              throw new RuleError(
                403,
                "Only approved hosts can create events. Apply to host a hackathon first.",
              );
            }
            const input = parse(eventInputSchema, body.event);
            const id = body.key
              ? await idForCreate(input.title, me, body.key)
              : newId(slugify(input.title));
            const saved = await insertEvent(store, createEvent(input, me, now, id, body.key));
            await announce(store, saved, actor);
            return answer(saved, await readEntries(store, saved.id));
          }

          const event = await mustRead(store, body.id);
          const entries = await readEntries(store, event.id);
          const stats = entryStats(entries);
          const countsBefore = countsOf(entries);
          // Keep the list's participant and entry counts current when they change.
          const recount = () => {
            const after = countsOf(entries);
            if (
              after.participants === countsBefore.participants &&
              after.entries === countsBefore.entries
            )
              return Promise.resolve();
            return putSummary(store, event, after, false).catch((err) =>
              console.error("hackathons: counts not updated:", err),
            );
          };
          const put = (w: string, e: Entry | null) => {
            if (e) entries[w] = e;
            else delete entries[w];
          };
          // Teammates the entrant took off their team stop pointing at it, so
          // they are free to join another team or lead their own.
          const releaseRemoved = async (before: Entry | null, after: Entry | null) => {
            const kept = new Set(after?.team.accepted ?? []);
            for (const m of before?.team.accepted ?? []) {
              if (kept.has(m) || entries[m]?.memberOf !== me) continue;
              put(
                m,
                await updateEntry(store, event.id, m, event.maxEntries, (cur) =>
                  cur && cur.memberOf === me ? { ...cur, memberOf: null } : cur,
                ),
              );
            }
          };

          switch (body.action) {
            case "update": {
              const input = parse(eventInputSchema, body.event);
              const saved = await changeEvent(store, event.id, (e) =>
                editEvent(e, input, me, now, stats),
              );
              if (!event.published && saved?.published) await announce(store, saved, actor);
              return answer(saved!, entries);
            }

            case "register": {
              const input = parse(registrationInputSchema, body.registration ?? {});
              const lead = memberOfAnother(entries, me);
              register(event, entries[me] ?? null, me, input, now, stats, lead);
              const before = entries[me] ?? null;
              const saved = await updateEntry(store, event.id, me, event.maxEntries, (cur) =>
                linkWallet(register(event, cur, me, input, now, stats, lead), myWallet),
              );
              put(me, saved);
              await releaseRemoved(before, saved);
              await noteEvent(store, me, event.id);
              await recount();
              await tellInvited(store, event, actor, before, saved);
              return answer(event, entries);
            }

            case "submit": {
              const input = parse(submissionInputSchema, body.submission);
              if (input.projectId) {
                const project = await readProject(store, input.projectId);
                if (!project) throw new RuleError(404, "No such project.");
                maySubmit(project, me);
              }
              const ctx = { stats, memberOf: memberOfAnother(entries, me) };
              const ids = () => newId("entry");
              // Refuse early, before holding the contract.
              submit(event, entries[me] ?? null, me, input, now, ids, ctx);
              const before = entries[me]?.submission ?? null;
              const sameContract =
                before?.contract === input.contract && before.chainId === input.chainId;
              await holdContract(store, event.id, input.chainId, input.contract, me);
              let saved: Entry | null;
              try {
                saved = await updateEntry(store, event.id, me, event.maxEntries, (cur) =>
                  linkWallet(submit(event, cur, me, input, now, ids, ctx), myWallet),
                );
              } catch (error) {
                if (!sameContract)
                  await releaseContract(store, event.id, input.chainId, input.contract, me).catch(
                    () => undefined,
                  );
                throw error;
              }
              if (before && !sameContract)
                await releaseContract(store, event.id, before.chainId, before.contract, me).catch(
                  () => undefined,
                );
              const entryBefore = entries[me] ?? null;
              put(me, saved);
              await releaseRemoved(entryBefore, saved);
              await noteEvent(store, me, event.id);
              await recount();
              await tellInvited(store, event, actor, entryBefore, saved);
              const sub = saved?.submission;
              if (before?.projectId && before.projectId !== input.projectId)
                await changeProject(store, before.projectId, (p) =>
                  unlinkSubmission(p, event.id),
                ).catch(() => undefined);
              if (sub && input.projectId)
                await changeProject(store, input.projectId, (p) =>
                  linkSubmission(p, {
                    eventId: event.id,
                    eventTitle: event.title,
                    submissionId: sub.id,
                    at: sub.at,
                  }),
                ).catch((err) => console.error("hackathons: project link:", err));
              // A shown entry may have changed: this instance lists it afresh.
              shownChanged(store);
              return answer(event, entries);
            }

            case "withdraw": {
              const before = entries[me]?.submission ?? null;
              const saved = await updateEntry(store, event.id, me, event.maxEntries, (cur) =>
                withdraw(event, cur, now),
              );
              put(me, saved);
              let current = event;
              if (before) {
                await releaseContract(store, event.id, before.chainId, before.contract, me).catch(
                  () => undefined,
                );
                if (before.projectId)
                  await changeProject(store, before.projectId, (p) =>
                    unlinkSubmission(p, event.id),
                  ).catch(() => undefined);
                // Its winner places, claim and build status (shortlisted)
                // go with it, so a new entry starts as submitted.
                if (
                  event.winners.some((w) => w.submissionId === before.id) ||
                  event.claims[before.id] ||
                  event.statuses?.[before.id]
                ) {
                  current =
                    (await changeEvent(store, event.id, (e) =>
                      forgetSubmission(e, before.id, now),
                    )) ?? event;
                }
              }
              shownChanged(store);
              await recount();
              return answer(current, entries);
            }

            case "join-team": {
              const captain = pid(body.captain);
              const hadEntry = !!entries[me];
              // Whose team each is really on: a stale `memberOf` does not count.
              const leads = {
                mine: memberOfAnother(entries, me),
                captain: memberOfAnother(entries, captain),
              };
              acceptInvite(
                event,
                entries[me] ?? null,
                entries[captain] ?? null,
                me,
                now,
                stats,
                leads,
              );
              const mine = await updateEntry(store, event.id, me, event.maxEntries, (cur) =>
                linkWallet(
                  acceptInvite(event, cur, entries[captain] ?? null, me, now, stats, leads).mine,
                  myWallet,
                ),
              );
              try {
                const lead = await updateEntry(
                  store,
                  event.id,
                  captain,
                  event.maxEntries,
                  (cur) =>
                    acceptInvite(event, mine, cur, me, now, stats, { ...leads, mine: captain })
                      .captain,
                );
                put(captain, lead);
              } catch (error) {
                // Undo the first half so the two entries agree. If that fails
                // too, the `memberOf` left behind is stale (the captain does not
                // list them) and is ignored, but say so.
                await updateEntry(store, event.id, me, event.maxEntries, (cur) =>
                  hadEntry ? (cur ? { ...cur, memberOf: null } : null) : null,
                ).catch((err) => console.error("hackathons: join-team rollback:", err));
                throw error;
              }
              put(me, mine);
              await noteEvent(store, me, event.id);
              await recount();
              {
                const lead = entries[captain];
                const team = teamLabel(lead?.team.name ?? "", event.title);
                const link = { to: "event" as const, id: event.id };
                await notify(store, [captain], {
                  kind: "team-joined",
                  text: `${actor.name} accepted your invite to ${team}`,
                  link,
                  actor: me,
                });
                await notify(
                  store,
                  (lead?.team.accepted ?? []).filter((m) => m !== me),
                  { kind: "team-joined", text: `${actor.name} joined ${team}`, link, actor: me },
                );
              }
              return answer(event, entries);
            }

            case "seeking": {
              put(
                me,
                await updateEntry(store, event.id, me, event.maxEntries, (cur) =>
                  setSeeking(event, cur, body.seeking, body.pitch, now),
                ),
              );
              return answer(event, entries);
            }

            case "entries-visibility": {
              const saved = await changeEvent(store, event.id, (e) =>
                setEntriesVisibility(e, me, body.public, now),
              );
              shownChanged(store);
              return answer(saved!, entries);
            }

            case "status": {
              const input = parse(statusInputSchema, body.status);
              const owner = ownerOfSubmission(entries, input.submissionId);
              const was = owner && entries[owner]?.submission;
              const wasStatus = was ? buildStatus(event, was) : null;
              const saved = await changeEvent(store, event.id, (e) =>
                setBuildStatus(e, entries, me, input, now),
              );
              shownChanged(store);
              if (owner && was && input.status === "shortlisted" && wasStatus !== "shortlisted")
                await notify(store, teamOf(entries[owner]), {
                  kind: "shortlisted",
                  text: shortlistedText(was.title, event.title),
                  link: { to: "event", id: event.id, tab: "projects" },
                  actor: me,
                });
              return answer(saved!, entries);
            }

            case "post-update": {
              const input = parse(updateInputSchema, body.update);
              const saved = await changeEvent(store, event.id, (e) =>
                postUpdate(e, me, input, newId("upd"), now),
              );
              await postToEvent(store, event.id, {
                kind: "event-update",
                text: `New update in ${event.title}: ${input.title}`,
                link: { to: "event", id: event.id, tab: "updates" },
                actor: me,
              });
              return answer(saved!, entries);
            }

            case "delete-update": {
              const saved = await changeEvent(store, event.id, (e) =>
                deleteUpdate(e, me, body.updateId, now),
              );
              return answer(saved!, entries);
            }

            case "leave-team": {
              const captain = pid(body.captain ?? entries[me]?.memberOf ?? "");
              if (captain && entries[captain]) {
                put(
                  captain,
                  await updateEntry(store, event.id, captain, event.maxEntries, (cur) =>
                    cur ? leaveTeam(null, cur, me).captain : null,
                  ),
                );
              }
              if (entries[me]) {
                // Declining someone's invitation leaves the team you are on.
                const lead = memberOfAnother(entries, me);
                put(
                  me,
                  await updateEntry(store, event.id, me, event.maxEntries, (cur) =>
                    cur ? (lead ? withLiveTeam(cur, lead) : leaveTeam(cur, null, me).mine) : null,
                  ),
                );
              }
              return answer(event, entries);
            }

            case "score": {
              const input = parse(scoreInputSchema, body.score);
              const owner = ownerOfSubmission(entries, input.submissionId);
              if (!owner) throw new RuleError(404, "No such entry.");
              score(event, entries[owner], me, input, now);
              put(
                owner,
                await updateEntry(store, event.id, owner, event.maxEntries, (cur) =>
                  score(event, cur, me, input, now),
                ),
              );
              return answer(event, entries);
            }

            case "review": {
              const input = parse(reviewInputSchema, body.review);
              const saved = await changeEvent(store, event.id, (e) =>
                reviewClaim(e, entries, me, input, now),
              );
              return answer(saved!, entries);
            }

            case "winners": {
              const input = parse(winnersInputSchema, body.winners);
              const saved = await changeEvent(store, event.id, (e) =>
                setWinners(e, entries, me, input, body.publish, now),
              );
              shownChanged(store);
              if (saved?.winnersPublishedAt) {
                for (const w of saved.winners) {
                  const owner = ownerOfSubmission(entries, w.submissionId);
                  if (!owner) continue;
                  await notify(store, teamOf(entries[owner]), {
                    kind: "won",
                    text: wonText(
                      w.prize,
                      entries[owner].submission?.title ?? "Your build",
                      saved.title,
                    ),
                    link: { to: "event", id: event.id, tab: "projects" },
                    actor: me,
                  });
                }
              }
              return answer(saved!, entries);
            }

            case "payout": {
              if (!isOrganiser(event, me))
                throw new RuleError(403, "Only this event's organisers can record payouts.");
              if (!event.winnersPublishedAt)
                throw new RuleError(409, "Publish the winners before recording payouts.");
              const winner = event.winners.find((w) => w.id === body.winner);
              const owner = winner && ownerOfSubmission(entries, winner.submissionId);
              if (!winner || !owner) throw new RuleError(404, "No such winner.");
              // Paid to the winner's wallet as linked now (it may have been
              // linked or changed after the deadline), else the one on entry.
              const ownerAccount = await (await userStore())?.byId(owner);
              const recipient = ownerAccount?.wallet?.address ?? entries[owner]?.wallet ?? null;
              if (!isWallet(recipient))
                throw new RuleError(409, "The winner has not linked a wallet for payouts yet.");
              const payer = myWallet;
              if (!payer) throw new RuleError(409, "Link a wallet to your account to pay prizes.");
              if (winner.payout)
                throw new RuleError(409, "This prize is already recorded as paid.");
              // Check on chain first, outside the write: it reads the network.
              const { checkPayout } = await import("@/lib/hackathons/payout.server");
              const check = await checkPayout({
                chainId: winner.chainId,
                txHash: body.txHash as Hex,
                payer,
                recipient,
                currency: winner.currency,
                amount: winner.amount,
                notBefore: event.winnersPublishedAt,
              });
              if (!check.ok) throw new RuleError(422, check.message);
              const hash = body.txHash.toLowerCase();
              const chainId = winner.chainId!;
              const release = await reservePayoutTx(store, chainId, hash, event.id, winner.id, now);
              try {
                const saved = await changeEvent(store, event.id, (e) =>
                  recordPayout(e, me, winner.id, {
                    txHash: hash,
                    chainId,
                    verified: true,
                    blockTime: check.blockTime,
                    at: now,
                  }),
                );
                return answer(saved!, entries);
              } catch (error) {
                if (release) await release().catch(() => undefined);
                throw error;
              }
            }
          }
        } catch (error) {
          if (error instanceof RuleError) return fail(error.status, error.message);
          console.error("hackathons:", error);
          return fail(500, "Could not save that. Try again.");
        }
      },
    },
  },
});
