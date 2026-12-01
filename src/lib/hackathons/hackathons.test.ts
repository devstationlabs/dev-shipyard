import { beforeAll, describe, expect, it } from "bun:test";
import { CLAIM_COOKIE, sealClaims, withOwner } from "@/lib/agent-access/claims.server";
import {
  RuleError,
  createEvent,
  editEvent,
  eventInputSchema,
  phaseOf,
  prizePool,
  recordPayout,
  register,
  score,
  setWinners,
  submissionInputSchema,
  submit,
  viewFor,
  withdraw,
} from "./model";

// The rules on their own, then the API with real signed-in sessions and the
// real records store (test/preload.ts gives the run its own folder).

process.env.SESSION_SECRET ??= "test-secret-for-hackathon-tests-0000000000000";

const ORG = "0x1111111111111111111111111111111111111111";
const JUDGE = "0x2222222222222222222222222222222222222222";
const ALICE = "0x3333333333333333333333333333333333333333";
const BOB = "0x4444444444444444444444444444444444444444";
const CONTRACT = "0x5555555555555555555555555555555555555555";
const T0 = 1_800_000_000_000;
const DAY = 86_400_000;

const input = (over: Record<string, unknown> = {}) =>
  eventInputSchema.parse({
    kind: "hackathon",
    title: "QIE Hackathon 4",
    host: "QIE",
    startsAt: T0,
    deadline: T0 + 7 * DAY,
    tracks: [{ id: "defi", name: "DeFi" }],
    prizes: [
      { label: "1st", amount: 5000, currency: "USDT" },
      { label: "2nd", amount: 500, currency: "QUSDC" },
      { label: "Best DeFi", amount: 200, currency: "QUSDC", track: "defi" },
    ],
    judges: [JUDGE],
    published: true,
    ...over,
  });
const entry = (over: Record<string, unknown> = {}) =>
  submissionInputSchema.parse({
    title: "QIE Lend",
    description: "Lending on QIE with QUSDC collateral and a liquidation bot.",
    chainId: 1983,
    contract: CONTRACT,
    track: "defi",
    appUrl: "https://lend.example",
    ...over,
  });
const open = T0 + DAY;
const fresh = () => createEvent(input(), ORG, T0 - DAY, "qie-hackathon-4-abcd");
let n = 0;
const ids = () => `entry-${++n}`;

describe("event rules", () => {
  it("moves through draft, upcoming, open, judging and ended", () => {
    const e = fresh();
    expect(phaseOf({ ...e, published: false }, open)).toBe("draft");
    expect(phaseOf(e, T0 - 1)).toBe("upcoming");
    expect(phaseOf(e, open)).toBe("open");
    expect(phaseOf(e, T0 + 8 * DAY)).toBe("judging");
    expect(phaseOf({ ...e, winnersPublishedAt: T0 + 9 * DAY }, T0 + 9 * DAY)).toBe("ended");
  });

  it("refuses a deadline before the start, bad links and non-QIE chains", () => {
    expect(() => input({ deadline: T0 - 1 })).toThrow();
    expect(() => entry({ appUrl: "javascript:alert(1)" })).toThrow();
    expect(() => entry({ chainId: 1 })).toThrow();
  });

  it("the creator is always an organiser; only organisers edit", () => {
    const e = fresh();
    expect(e.organisers).toContain(ORG);
    expect(() => editEvent(e, input({ title: "Hijacked" }), ALICE, open)).toThrow(RuleError);
    const edited = editEvent(e, input({ organisers: [] }), ORG, open);
    expect(edited.organisers).toEqual([ORG]);
  });

  it("submissions: only while open, one per wallet, editable, register you", () => {
    let e = fresh();
    expect(() => submit(e, ALICE, entry(), T0 - 1, ids)).toThrow("not open yet");
    const first = submit(e, ALICE, entry(), open, ids);
    e = first.event;
    expect(e.registrations.map((r) => r.wallet)).toEqual([ALICE]);
    const again = submit(e, ALICE, entry({ title: "QIE Lend v2" }), open + 1, ids);
    expect(again.event.submissions).toHaveLength(1);
    expect(again.submission.id).toBe(first.submission.id);
    expect(again.submission.title).toBe("QIE Lend v2");
    expect(() => submit(again.event, BOB, entry(), open, ids)).toThrow("already in another entry");
    expect(() =>
      submit(again.event, BOB, entry({ contract: BOB, track: "nft" }), open, ids),
    ).toThrow("Unknown track");
    expect(() => submit(again.event, BOB, entry({ contract: BOB }), T0 + 8 * DAY, ids)).toThrow(
      "closed",
    );
  });

  it("only refuses networks the event does not accept", () => {
    const testnetOnly = createEvent(input({ chains: [1983] }), ORG, T0, "x-1234");
    expect(() => submit(testnetOnly, ALICE, entry({ chainId: 1990 }), open, ids)).toThrow(
      "network",
    );
  });

  it("withdraw removes the entry and its scores", () => {
    let e = submit(fresh(), ALICE, entry(), open, ids).event;
    e = score(e, JUDGE, { submissionId: e.submissions[0].id, score: 7, note: "" }, open);
    e = withdraw(e, ALICE, open);
    expect(e.submissions).toHaveLength(0);
    expect(e.scores).toHaveLength(0);
  });

  it("judging: judges and organisers score, builders cannot; one score per judge", () => {
    let e = submit(fresh(), ALICE, entry(), open, ids).event;
    const id = e.submissions[0].id;
    expect(() => score(e, BOB, { submissionId: id, score: 9, note: "" }, open)).toThrow(RuleError);
    e = score(e, JUDGE, { submissionId: id, score: 6, note: "ok" }, open);
    e = score(e, JUDGE, { submissionId: id, score: 8, note: "better" }, open);
    e = score(e, ORG, { submissionId: id, score: 10, note: "" }, open);
    expect(e.scores).toHaveLength(2);
    const view = viewFor(e, JUDGE, open)!;
    expect(view.summaries[id]).toEqual({ average: 9, count: 2 });
  });

  it("winners: organisers only, published after the deadline, payouts kept", () => {
    let e = submit(fresh(), ALICE, entry(), open, ids).event;
    const id = e.submissions[0].id;
    const pick = {
      winners: [{ submissionId: id, prize: "2nd", amount: 500, currency: "QUSDC" as const }],
    };
    expect(() => setWinners(e, ALICE, pick, false, open)).toThrow(RuleError);
    expect(() => setWinners(e, ORG, pick, true, open)).toThrow("once submissions have closed");
    e = setWinners(e, ORG, pick, false, open);
    e = recordPayout(e, ORG, 0, { txHash: "0xabc", chainId: 1990, verified: true, at: open });
    e = setWinners(e, ORG, pick, true, T0 + 8 * DAY);
    expect(e.winnersPublishedAt).toBe(T0 + 8 * DAY);
    expect(e.winners[0].payout?.txHash).toBe("0xabc");
    expect(() =>
      recordPayout(e, ORG, 0, { txHash: "0xABC", chainId: 1990, verified: true, at: 1 }),
    ).toThrow("already recorded");
  });

  it("what each viewer sees", () => {
    let e = submit(fresh(), ALICE, entry(), open, ids).event;
    e = register(e, BOB, { team: "", members: [] }, open);
    // Before the deadline: builders see only their own entry, no scores.
    const bob = viewFor(e, BOB, open)!;
    expect(bob.submissions).toHaveLength(0);
    expect(bob.entryCount).toBe(1);
    expect(bob.registrations).toHaveLength(0);
    expect(bob.role).toBe("builder");
    expect(viewFor(e, ALICE, open)!.mine?.title).toBe("QIE Lend");
    expect(viewFor(e, JUDGE, open)!.submissions).toHaveLength(1);
    // After the deadline everyone sees the entries; drafts stay hidden.
    expect(viewFor(e, null, T0 + 8 * DAY)!.submissions).toHaveLength(1);
    expect(viewFor({ ...e, published: false }, BOB, open)).toBeNull();
    expect(viewFor({ ...e, published: false }, ORG, open)?.role).toBe("organiser");
  });

  it("adds up the prize pool by currency", () => {
    expect(prizePool(fresh().prizes)).toEqual([
      { currency: "USDT", amount: 5000 },
      { currency: "QUSDC", amount: 700 },
    ]);
  });
});

// --- the API ------------------------------------------------------------------

type Handler = (ctx: { request: Request }) => Promise<Response>;
// API answers are read loosely in these tests.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = Record<string, any>;
let api: Record<string, Handler>;
beforeAll(async () => {
  process.env.HACKATHON_ORGANISERS = ORG;
  const { Route } = await import("@/routes/api.hackathons");
  api = (Route as unknown as { options: { server: { handlers: Record<string, Handler> } } }).options
    .server.handlers;
});
const cookie = (w: string) => `${CLAIM_COOKIE}=${sealClaims(withOwner(null, w))}`;
const post = async (who: string | null, body: unknown) => {
  const res = await api.POST({
    request: new Request("https://console.devstation.online/api/hackathons", {
      method: "POST",
      headers: { "content-type": "application/json", ...(who ? { cookie: cookie(who) } : {}) },
      body: JSON.stringify(body),
    }),
  });
  return { status: res.status, body: (await res.json()) as Answer };
};
const get = async (who: string | null, query = "") => {
  const res = await api.GET({
    request: new Request(`https://console.devstation.online/api/hackathons${query}`, {
      headers: who ? { cookie: cookie(who) } : {},
    }),
  });
  return { status: res.status, body: (await res.json()) as Answer };
};

describe("/api/hackathons", () => {
  const now = Date.now();
  const live = {
    kind: "hackathon",
    title: "API Test Hackathon",
    host: "QIE",
    startsAt: now - DAY,
    deadline: now + DAY,
    published: true,
    judges: [JUDGE],
  };
  let id = "";

  it("asks for a signature before any change", async () => {
    const r = await post(null, { action: "create", event: live });
    expect(r.status).toBe(401);
    expect(r.body.reason).toBe("no_grant");
  });

  it("only listed organisers create events", async () => {
    expect((await post(ALICE, { action: "create", event: live })).status).toBe(403);
    const r = await post(ORG, { action: "create", event: live });
    expect(r.status).toBe(200);
    id = r.body.event.id;
    expect(id).toMatch(/^api-test-hackathon-[0-9a-f]{8}$/);
    expect((await get(ORG)).body.canCreate).toBe(true);
    expect((await get(ALICE)).body.canCreate).toBe(false);
  });

  it("lists published events for everyone", async () => {
    const list = (await get(null)).body.events as Array<{ id: string; phase: string }>;
    expect(list.find((e) => e.id === id)?.phase).toBe("open");
  });

  it("a builder submits; the wallet comes from the session, not the body", async () => {
    const r = await post(ALICE, {
      action: "submit",
      id,
      submission: { ...entry({ contract: ALICE }), wallet: BOB },
    });
    expect(r.status).toBe(200);
    expect(r.body.event.mine.wallet).toBe(ALICE.toLowerCase());
  });

  it("explains a refused change", async () => {
    const r = await post(BOB, { action: "submit", id, submission: entry({ contract: ALICE }) });
    expect(r.status).toBe(409);
    expect(r.body.message).toContain("already in another entry");
    expect((await post(BOB, { action: "submit", id, submission: { title: "x" } })).status).toBe(
      400,
    );
  });

  it("judges score and see entry checks; builders do not", async () => {
    const view = (await get(JUDGE, `?id=${id}`)).body.event;
    const sub = view.submissions[0].id;
    expect(
      (await post(JUDGE, { action: "score", id, score: { submissionId: sub, score: 8 } })).status,
    ).toBe(200);
    expect(
      (await post(BOB, { action: "score", id, score: { submissionId: sub, score: 1 } })).status,
    ).toBe(403);
    expect((await get(BOB, `?id=${id}&proof=1`)).status).toBe(403);
    expect((await get(BOB, `?id=${id}`)).body.event.scores).toEqual([]);
  });

  it("refuses a payout that cannot be shown on chain", async () => {
    const view = (await get(ORG, `?id=${id}`)).body.event;
    await post(ORG, {
      action: "winners",
      id,
      publish: false,
      winners: {
        winners: [
          { submissionId: view.submissions[0].id, prize: "1st", amount: 5, currency: "USDT" },
        ],
      },
    });
    const r = await post(ORG, {
      action: "payout",
      id,
      index: 0,
      txHash: `0x${"a".repeat(64)}`,
      chainId: 1983,
    });
    expect(r.status).toBe(422);
    expect(r.body.message).toContain("USDT");
  });

  it("unknown events are 404", async () => {
    expect((await get(null, "?id=nope-0000")).status).toBe(404);
    expect((await post(ALICE, { action: "register", id: "nope-0000" })).status).toBe(404);
  });
});
