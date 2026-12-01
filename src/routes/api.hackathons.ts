import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import type { Hex } from "viem";
import { grantedOwner } from "@/lib/accounts.server";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import {
  EVENT_ID,
  RuleError,
  createEvent,
  editEvent,
  eventInputSchema,
  isJudge,
  isOrganiser,
  mayCreate,
  newId,
  parseAllowList,
  recordPayout,
  register,
  registrationInputSchema,
  score,
  scoreInputSchema,
  setWinners,
  slugify,
  submissionInputSchema,
  submit,
  summarise,
  viewFor,
  winnersInputSchema,
  withdraw,
  phaseOf,
} from "@/lib/hackathons/model";
import {
  changeEvent,
  hackathonStore,
  insertEvent,
  listEvents,
  readEvent,
} from "@/lib/hackathons/store.server";

// Hackathons and bounties (lib/hackathons/model.ts has the rules).
//
// GET  /api/hackathons                 -> { events, canCreate, viewer }
// GET  /api/hackathons?id=…            -> { event, canCreate, viewer }
// GET  /api/hackathons?id=…&proof=1    -> { proofs }   judges only
// POST /api/hackathons { action, … }   -> { event }    signed-in wallet only
//
// The acting wallet is always the one that signed in at /api/access (an
// httpOnly cookie), never one named in the body. Creating events is limited
// to wallets on HACKATHON_ORGANISERS.

const HOUR = 60 * 60 * 1000;

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), event: z.unknown() }),
  z.object({ action: z.literal("update"), id: z.string(), event: z.unknown() }),
  z.object({ action: z.literal("register"), id: z.string(), registration: z.unknown().optional() }),
  z.object({ action: z.literal("submit"), id: z.string(), submission: z.unknown() }),
  z.object({ action: z.literal("withdraw"), id: z.string() }),
  z.object({ action: z.literal("score"), id: z.string(), score: z.unknown() }),
  z.object({
    action: z.literal("winners"),
    id: z.string(),
    winners: z.unknown(),
    publish: z.boolean(),
  }),
  z.object({
    action: z.literal("payout"),
    id: z.string(),
    index: z.number().int().min(0).max(100),
    txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
    chainId: z.union([z.literal(1983), z.literal(1990)]),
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

export const Route = createFileRoute("/api/hackathons")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const store = await hackathonStore();
        if (!store) return NO_STORE();
        const viewer = grantedOwner(request)?.toLowerCase() ?? null;
        const canCreate = mayCreate(viewer, allowList());
        const url = new URL(request.url);
        const id = url.searchParams.get("id");
        if (!checkRateLimit(`hack:get:${clientKeyFromRequest(request)}`, 600, HOUR)) {
          return fail(429, "Too many requests. Try again later.");
        }

        if (id) {
          const event = await readEvent(store, id);
          const view = event && viewFor(event, viewer);
          if (!event || !view) return fail(404, "No such event.");
          if (url.searchParams.get("proof") === "1") {
            if (!isJudge(event, viewer)) return fail(403, "Only judges see entry checks.");
            const { entryProof } = await import("@/lib/hackathons/proof.server");
            const proofs: Record<string, unknown> = {};
            // A few at a time: each is several explorer and RPC reads.
            const subs = event.submissions;
            for (let i = 0; i < subs.length; i += 4) {
              const batch = subs.slice(i, i + 4);
              const got = await Promise.all(
                batch.map((s) => entryProof(s.chainId, s.contract, [s.wallet, ...s.members])),
              );
              batch.forEach((s, j) => (proofs[s.id] = got[j]));
            }
            return Response.json({ ok: true, proofs });
          }
          return Response.json({ ok: true, event: view, canCreate, viewer });
        }

        const events = (await listEvents(store))
          .filter((e) => phaseOf(e) !== "draft" || isOrganiser(e, viewer))
          .map((e) => summarise(e))
          .sort((a, b) => b.deadline - a.deadline);
        return Response.json({ ok: true, events, canCreate, viewer });
      },

      POST: async ({ request }) => {
        const me = grantedOwner(request)?.toLowerCase() ?? null;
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
          let saved;
          switch (body.action) {
            case "create": {
              if (!mayCreate(me, allowList())) {
                throw new RuleError(
                  403,
                  "Only hackathon organisers can create events. Ask DevStation to add your wallet.",
                );
              }
              const input = parse(eventInputSchema, body.event);
              saved = await insertEvent(
                store,
                createEvent(input, me, now, newId(slugify(input.title))),
              );
              break;
            }
            case "update": {
              const input = parse(eventInputSchema, body.event);
              saved = await changeEvent(store, body.id, (e) => editEvent(e, input, me, now));
              break;
            }
            case "register": {
              const input = parse(registrationInputSchema, body.registration ?? {});
              saved = await changeEvent(store, body.id, (e) => register(e, me, input, now));
              break;
            }
            case "submit": {
              const input = parse(submissionInputSchema, body.submission);
              saved = await changeEvent(
                store,
                body.id,
                (e) => submit(e, me, input, now, () => newId("entry")).event,
              );
              break;
            }
            case "withdraw":
              saved = await changeEvent(store, body.id, (e) => withdraw(e, me, now));
              break;
            case "score": {
              const input = parse(scoreInputSchema, body.score);
              saved = await changeEvent(store, body.id, (e) => score(e, me, input, now));
              break;
            }
            case "winners": {
              const input = parse(winnersInputSchema, body.winners);
              saved = await changeEvent(store, body.id, (e) =>
                setWinners(e, me, input, body.publish, now),
              );
              break;
            }
            case "payout": {
              // Check on chain first, outside the write: it reads the network.
              const event = EVENT_ID.test(body.id) ? await readEvent(store, body.id) : null;
              if (!event) throw new RuleError(404, "No such event.");
              if (!isOrganiser(event, me))
                throw new RuleError(403, "Only this event's organisers can record payouts.");
              const winner = event.winners[body.index];
              const entry = winner && event.submissions.find((s) => s.id === winner.submissionId);
              if (!winner || !entry) throw new RuleError(404, "No such winner.");
              const { checkPayout } = await import("@/lib/hackathons/payout.server");
              const check = await checkPayout({
                chainId: body.chainId,
                txHash: body.txHash as Hex,
                payer: me,
                recipient: entry.wallet,
                currency: winner.currency,
                amount: winner.amount,
              });
              if (!check.ok) throw new RuleError(422, check.message);
              saved = await changeEvent(store, body.id, (e) =>
                recordPayout(e, me, body.index, {
                  txHash: body.txHash.toLowerCase(),
                  chainId: body.chainId,
                  verified: true,
                  at: now,
                }),
              );
              break;
            }
          }
          if (!saved) return fail(404, "No such event.");
          return Response.json({ ok: true, event: viewFor(saved, me, now) });
        } catch (error) {
          if (error instanceof RuleError) return fail(error.status, error.message);
          console.error("hackathons:", error);
          return fail(500, "Could not save that. Try again.");
        }
      },
    },
  },
});
