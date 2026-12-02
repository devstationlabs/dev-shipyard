import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import type { Hex } from "viem";
import { grantedOwner } from "@/lib/accounts.server";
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
  isWallet,
  linkWallet,
  pid,
  teamWallets,
  viewFor,
  winnersInputSchema,
  withdraw,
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
  releasePayoutTx,
  reservePayoutTx,
  saveProof,
  updateEntry,
} from "@/lib/hackathons/store.server";
import type { DocStore } from "@/lib/records/doc-store.server";

// Hackathons and bounties (lib/hackathons/model.ts has the rules).
//
// GET  /api/hackathons                       -> { events, canCreate, viewer }
// GET  /api/hackathons?id=…                  -> { event, canCreate, viewer }
// GET  /api/hackathons?id=…&proof=<entry id> -> { proof }   judges only, one
//                                               entry per request
// POST /api/hackathons { action, … }         -> { event }   signed-in wallet only
//
// The acting wallet is always the one that signed in at /api/access (an
// httpOnly cookie), never one named in the body. Creating events is limited
// to wallets on HACKATHON_ORGANISERS.

const HOUR = 60 * 60 * 1000;
const participant = z.string().regex(/^[A-Za-z0-9_:.-]{3,80}$/);

/** Who is acting: an opaque participant id. Today that is the signed-in
 *  wallet; account sessions plug in here. */
function participantOf(request: Request): string | null {
  const owner = grantedOwner(request);
  return owner ? pid(owner) : null;
}

/** The wallet the acting participant pays and is paid with, if any. A wallet
 *  session is its own wallet; an account's linked wallet plugs in here. */
function walletOf(_request: Request, me: string): string | null {
  return isWallet(me) ? me : null;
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

const countsOf = (entries: Entries) => {
  const list = Object.values(entries);
  return { participants: list.length, entries: list.filter((x) => x.submission).length };
};

async function proofFor(store: DocStore, event: HackEvent, entries: Entries, submissionId: string) {
  const owner = ownerOfSubmission(entries, submissionId);
  const entry = owner ? entries[owner] : null;
  if (!entry?.submission) throw new RuleError(404, "No such entry.");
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
        const viewer = participantOf(request);
        const canCreate = mayCreate(viewer, allowList());
        const url = new URL(request.url);
        const id = url.searchParams.get("id");
        const proof = url.searchParams.get("proof");
        const limited = proof
          ? !checkRateLimit(`hack:proof:${viewer ?? clientKeyFromRequest(request)}`, 3000, HOUR)
          : !checkRateLimit(`hack:get:${clientKeyFromRequest(request)}`, 600, HOUR);
        if (limited) return fail(429, "Too many requests. Try again later.");

        try {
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
            // Keep the list's counts roughly current without a write per view.
            await putSummary(store, event, countsOf(entries), true).catch(() => undefined);
            return Response.json({ ok: true, event: view, canCreate, viewer });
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
        const me = participantOf(request);
        if (!me)
          return fail(401, "Connect your wallet and sign once. It costs no gas.", "no_grant");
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
          const body = parse(actionSchema, await request.json().catch(() => null));
          const answer = (event: HackEvent, entries: Entries) =>
            Response.json({ ok: true, event: viewFor(event, entries, me, now) });

          if (body.action === "create") {
            if (!mayCreate(me, allowList())) {
              throw new RuleError(
                403,
                "Only hackathon organisers can create events. Ask DevStation to add your wallet.",
              );
            }
            const input = parse(eventInputSchema, body.event);
            const id = body.key
              ? await idForCreate(input.title, me, body.key)
              : newId(slugify(input.title));
            const saved = await insertEvent(store, createEvent(input, me, now, id, body.key));
            return answer(saved, await readEntries(store, saved.id));
          }

          const event = await mustRead(store, body.id);
          const entries = await readEntries(store, event.id);
          const stats = entryStats(entries);
          const put = (w: string, e: Entry | null) => {
            if (e) entries[w] = e;
            else delete entries[w];
          };

          switch (body.action) {
            case "update": {
              const input = parse(eventInputSchema, body.event);
              const saved = await changeEvent(store, event.id, (e) =>
                editEvent(e, input, me, now, stats),
              );
              return answer(saved!, entries);
            }

            case "register": {
              const input = parse(registrationInputSchema, body.registration ?? {});
              register(event, entries[me] ?? null, me, input, now, stats);
              put(
                me,
                await updateEntry(store, event.id, me, event.maxEntries, (cur) =>
                  linkWallet(register(event, cur, me, input, now, stats), walletOf(request, me)),
                ),
              );
              return answer(event, entries);
            }

            case "submit": {
              const input = parse(submissionInputSchema, body.submission);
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
                  linkWallet(submit(event, cur, me, input, now, ids, ctx), walletOf(request, me)),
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
              put(me, saved);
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
                if (
                  event.winners.some((w) => w.submissionId === before.id) ||
                  event.claims[before.id]
                )
                  current =
                    (await changeEvent(store, event.id, (e) =>
                      forgetSubmission(e, before.id, now),
                    )) ?? event;
              }
              return answer(current, entries);
            }

            case "join-team": {
              const captain = pid(body.captain);
              const hadEntry = !!entries[me];
              acceptInvite(event, entries[me] ?? null, entries[captain] ?? null, me, now, stats);
              const mine = await updateEntry(store, event.id, me, event.maxEntries, (cur) =>
                linkWallet(
                  acceptInvite(event, cur, entries[captain] ?? null, me, now, stats).mine,
                  walletOf(request, me),
                ),
              );
              try {
                const lead = await updateEntry(
                  store,
                  event.id,
                  captain,
                  event.maxEntries,
                  (cur) => acceptInvite(event, mine, cur, me, now, stats).captain,
                );
                put(captain, lead);
              } catch (error) {
                // Undo the first half so the two entries agree.
                await updateEntry(store, event.id, me, event.maxEntries, (cur) =>
                  hadEntry ? (cur ? { ...cur, memberOf: null } : null) : null,
                ).catch(() => undefined);
                throw error;
              }
              put(me, mine);
              return answer(event, entries);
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
                put(
                  me,
                  await updateEntry(store, event.id, me, event.maxEntries, (cur) =>
                    cur ? leaveTeam(cur, null, me).mine : null,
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
              const recipient = entries[owner]?.wallet ?? null;
              if (!isWallet(recipient))
                throw new RuleError(409, "The winner has not linked a wallet for payouts yet.");
              const payer = walletOf(request, me);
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
              await reservePayoutTx(store, chainId, hash, event.id, winner.id, now);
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
                await releasePayoutTx(store, chainId, hash, event.id, winner.id).catch(
                  () => undefined,
                );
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
