import { afterEach, beforeAll, describe, expect, it, setSystemTime } from "bun:test";
import { diskDocStore } from "@/lib/records/doc-store.server";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  RuleError,
  acceptInvite,
  createEvent,
  editEvent,
  entryStats,
  eventInputSchema,
  forgetSubmission,
  formatAmount,
  idForCreate,
  leaveTeam,
  listItem,
  registrationClosesAt,
  registrationIsOpen,
  summarise,
  memberOfAnother,
  normaliseAmount,
  phaseOf,
  prizePool,
  recordPayout,
  register,
  reviewClaim,
  score,
  buildStatus,
  checkEventForm,
  checkSubmissionForm,
  setBuildStatus,
  setEntriesVisibility,
  setWinners,
  submissionInputSchema,
  submit,
  teamOf,
  teamWallets,
  linkWallet,
  toUnits,
  viewFor,
  withdraw,
  winnerId,
  type Entries,
  type Entry,
  type HackEvent,
} from "./model";
import {
  SHARDS,
  hackathonStore,
  holdContract,
  insertEvent,
  readEntries,
  releaseContract,
  reservePayoutTx,
  shardCap,
  shardOf,
  updateEntry,
} from "./store.server";

// The rules on their own, then the store, then the API with real signed-in
// sessions and the real records store (test/preload.ts gives the run its own
// folder).

process.env.SESSION_SECRET ??= "test-secret-for-hackathon-tests-0000000000000";

const ORG = "0x1111111111111111111111111111111111111111";
const JUDGE = "0x2222222222222222222222222222222222222222";
const ALICE = "0x3333333333333333333333333333333333333333";
const BOB = "0x4444444444444444444444444444444444444444";
const CAROL = "0x6666666666666666666666666666666666666666";
const CONTRACT = "0x5555555555555555555555555555555555555555";
const DAVE = "0x7777777777777777777777777777777777777777";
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
      { id: "first", label: "1st", amount: 5000, currency: "USDT" },
      { id: "second", label: "2nd", amount: "500", currency: "QUSDC" },
      { id: "defi", label: "Best DeFi", amount: "200.5", currency: "QIE", track: "defi" },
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
const closed = T0 + 8 * DAY;
const fresh = (over: Record<string, unknown> = {}) =>
  createEvent(input(over), ORG, T0 - DAY, "qie-hackathon-4-abcd");
let n = 0;
const ids = () => `entry-${++n}`;
const noCtx = (entries: Entries = {}) => ({ stats: entryStats(entries), memberOf: null });

/** Register (when not yet) and submit, filing the entry as the API does. */
function enter(e: HackEvent, entries: Entries, who: string, over = {}, at = open): Entries {
  const w = who.toLowerCase();
  const current =
    entries[w] ??
    register(e, null, w, {}, Math.min(at, e.registrationEndsAt ?? at) - 1, entryStats(entries));
  const next = submit(e, current, w, entry(over), at, ids, {
    stats: entryStats(entries),
    memberOf: memberOfAnother(entries, w),
  });
  return { ...entries, [w]: next };
}
const subOf = (entries: Entries, who: string) => entries[who.toLowerCase()].submission!;

describe("formatting", () => {
  it("names the time zone and gives the UTC moment", async () => {
    const { localZone, money, utc, when } = await import("./format");
    expect(() => when(T0)).not.toThrow();
    expect(when(T0)).toMatch(/\d/);
    expect(utc(T0)).toBe("2027-01-15 08:00 UTC");
    expect(localZone(T0)).toMatch(/\(UTC[+-]\d\d:\d\d\)$/);
    expect(money("1234.000001", "QUSDC")).toBe("1,234.000001 QUSDC");
    expect(money(5000, "USDT")).toBe("5,000 USDT");
  });
});

describe("amounts", () => {
  it("keeps prize amounts exact, as decimal strings", () => {
    expect(normaliseAmount("1234.567890123456789")).toBe("1234.567890123456789");
    expect(normaliseAmount("0.000001")).toBe("0.000001");
    expect(normaliseAmount("1.50")).toBe("1.5");
    expect(normaliseAmount(0.1)).toBe("0.1");
    expect(normaliseAmount("0")).toBeNull();
    expect(normaliseAmount("-1")).toBeNull();
    expect(normaliseAmount("1e5")).toBeNull();
    expect(normaliseAmount("0.0000000000000000001")).toBeNull();
    expect(formatAmount("12500.000001")).toBe("12,500.000001");
  });

  it("converts to token units without rounding, refusing what cannot be paid exactly", () => {
    expect(toUnits("200.5", 18)).toBe(200_500_000_000_000_000_000n);
    expect(toUnits("0.000001", 6)).toBe(1n);
    expect(toUnits("0.0000001", 6)).toBeNull();
  });

  it("adds up the prize pool by currency, exactly", () => {
    expect(prizePool(fresh().prizes)).toEqual([
      { currency: "USDT", amount: "5000" },
      { currency: "QUSDC", amount: "500" },
      { currency: "QIE", amount: "200.5" },
    ]);
    expect(
      prizePool([
        { amount: "0.1", currency: "QIE" },
        { amount: "0.2", currency: "QIE" },
      ]),
    ).toEqual([{ currency: "QIE", amount: "0.3" }]);
  });

  it("fixes each prize's network: QIE and QUSDC default to Mainnet, USDT has none", () => {
    const e = fresh();
    expect(e.prizes.map((p) => [p.id, p.chainId])).toEqual([
      ["first", undefined],
      ["second", 1990],
      ["defi", 1990],
    ]);
    const t = createEvent(
      input({ prizes: [{ label: "Test prize", amount: "1", currency: "QIE", chainId: 1983 }] }),
      ORG,
      T0,
      "t-0000",
    );
    expect(t.prizes[0]).toMatchObject({ id: "test-prize", chainId: 1983 });
  });
});

describe("event rules", () => {
  it("moves through draft, upcoming, open, judging and ended", () => {
    const e = fresh();
    expect(phaseOf({ ...e, published: false }, open)).toBe("draft");
    expect(phaseOf(e, T0 - 1)).toBe("upcoming");
    expect(phaseOf(e, open)).toBe("open");
    expect(phaseOf(e, closed)).toBe("judging");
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
    expect(() => editEvent(e, input({ title: "Hijacked" }), ALICE, open, entryStats({}))).toThrow(
      RuleError,
    );
    const edited = editEvent(e, input({ organisers: [] }), ORG, open, entryStats({}));
    expect(edited.organisers).toEqual([ORG]);
  });

  it("the same create retry key always gives the same event id", async () => {
    const a = await idForCreate("QIE Hackathon", ORG, "retry-key-0001");
    expect(a).toMatch(/^qie-hackathon-[0-9a-f]{8}$/);
    expect(await idForCreate("QIE Hackathon", ORG, "retry-key-0001")).toBe(a);
    expect(await idForCreate("QIE Hackathon", ORG, "retry-key-0002")).not.toBe(a);
    expect(await idForCreate("QIE Hackathon", ALICE, "retry-key-0001")).not.toBe(a);
  });
});

describe("locks once there are entries", () => {
  const withEntry = () => {
    const e = fresh();
    return { e, entries: enter(e, {}, ALICE) };
  };

  it("cannot go back to a draft, drop a network or track in use, or open later", () => {
    const { e, entries } = withEntry();
    const stats = entryStats(entries);
    expect(() => editEvent(e, input({ published: false }), ORG, open, stats)).toThrow("draft");
    expect(() => editEvent(e, input({ chains: [1990] }), ORG, open, stats)).toThrow("Testnet");
    expect(() => editEvent(e, input({ tracks: [] }), ORG, open, stats)).toThrow("defi");
    expect(() => editEvent(e, input({ startsAt: open + DAY }), ORG, open, stats)).toThrow(
      "open later",
    );
    expect(() => editEvent(e, input({ kind: "bounty" }), ORG, open, stats)).toThrow("kinds");
    // Other edits are fine.
    expect(editEvent(e, input({ title: "QIE Hackathon 4b" }), ORG, open, stats).title).toBe(
      "QIE Hackathon 4b",
    );
    // With no entries the same changes are allowed.
    expect(editEvent(e, input({ published: false }), ORG, open, entryStats({})).published).toBe(
      false,
    );
  });

  it("cannot reopen once entries have been made public", () => {
    const { e, entries } = withEntry();
    const stats = entryStats(entries);
    const shown = setEntriesVisibility(e, ORG, true, closed);
    expect(() => editEvent(shown, input({ deadline: closed + DAY }), ORG, closed, stats)).toThrow(
      "cannot reopen",
    );
    // Hidden again, they were still seen: it stays closed.
    const hidden = setEntriesVisibility(shown, ORG, false, closed);
    expect(hidden.entriesPublicAt).toBe(closed);
    expect(() => editEvent(hidden, input({ deadline: closed + DAY }), ORG, closed, stats)).toThrow(
      "cannot reopen",
    );
    // Never made public: the organisers may reopen after the deadline.
    expect(editEvent(e, input({ deadline: closed + DAY }), ORG, closed, stats).deadline).toBe(
      closed + DAY,
    );
    // Moving the deadline while still open is fine.
    expect(editEvent(shown, input({ deadline: T0 + 9 * DAY }), ORG, open, stats).deadline).toBe(
      T0 + 9 * DAY,
    );
  });

  it("changing a prize changes its winners' terms and drops a stale payout", () => {
    const { e, entries } = withEntry();
    const sub = subOf(entries, ALICE);
    let ev = setWinners(
      e,
      entries,
      ORG,
      { winners: [{ submissionId: sub.id, prizeId: "second" }] },
      false,
      open,
    );
    // A payout recorded against the old terms (forced here) must not survive.
    ev = {
      ...ev,
      winners: ev.winners.map((w) => ({
        ...w,
        payout: { txHash: "0x1", chainId: 1990, verified: true as const, blockTime: 1, at: 1 },
      })),
    };
    const prizes = input().prizes.map((p) => (p.id === "second" ? { ...p, amount: "600" } : p));
    const edited = editEvent(ev, { ...input(), prizes }, ORG, open, entryStats(entries));
    expect(edited.winners[0].amount).toBe("600");
    expect(edited.winners[0].payout).toBeUndefined();
    // Removing the prize removes the winner.
    const gone = editEvent(
      ev,
      { ...input(), prizes: prizes.filter((p) => p.id !== "second") },
      ORG,
      open,
      entryStats(entries),
    );
    expect(gone.winners).toHaveLength(0);
  });
});

describe("entries", () => {
  it("submissions: only while open, one per wallet, editable, register you", () => {
    const e = fresh();
    expect(() => submit(e, null, ALICE, entry(), T0 - 1, ids, noCtx())).toThrow("not open yet");
    let entries = enter(e, {}, ALICE);
    const first = subOf(entries, ALICE);
    expect(Object.keys(entries)).toEqual([ALICE]);
    entries = enter(e, entries, ALICE, { title: "QIE Lend v2" }, open + 1);
    expect(subOf(entries, ALICE).id).toBe(first.id);
    expect(subOf(entries, ALICE).title).toBe("QIE Lend v2");
    expect(() =>
      submit(e, null, BOB, entry({ contract: BOB, track: "nft" }), open, ids, noCtx(entries)),
    ).toThrow("Unknown track");
    expect(() =>
      submit(e, null, BOB, entry({ contract: BOB }), closed, ids, noCtx(entries)),
    ).toThrow("closed");
  });

  it("only refuses networks the event does not accept", () => {
    const testnetOnly = createEvent(input({ chains: [1983] }), ORG, T0, "x-1234");
    expect(() =>
      submit(testnetOnly, null, ALICE, entry({ chainId: 1990 }), open, ids, noCtx()),
    ).toThrow("network");
  });

  it("an edited entry loses its scores; an unchanged one keeps them", () => {
    const e = fresh();
    let entries = enter(e, {}, ALICE);
    const id = subOf(entries, ALICE).id;
    entries[ALICE] = score(
      e,
      entries[ALICE],
      JUDGE,
      { submissionId: id, score: 7, note: "" },
      open,
    );
    expect(entries[ALICE].scores).toHaveLength(1);
    entries = enter(e, entries, ALICE, {}, open + 1);
    expect(entries[ALICE].scores).toHaveLength(1);
    entries = enter(e, entries, ALICE, { description: "Now with a second liquidation bot too." });
    expect(entries[ALICE].scores).toHaveLength(0);
  });

  it("refuses new entries once the event is full", () => {
    const e = fresh({ maxEntries: 1 });
    const entries = enter(e, {}, ALICE);
    // Nobody else can register, so nobody else can submit.
    expect(() => submit(e, null, BOB, entry({ contract: BOB }), open, ids, noCtx(entries))).toThrow(
      "Register for this hackathon first",
    );
    expect(() =>
      register(e, null, BOB, { team: "", invite: [] }, open, entryStats(entries)),
    ).toThrow("full");
    // The entrant already in can still edit.
    expect(() => enter(e, entries, ALICE, { title: "Still in" })).not.toThrow();
  });

  it("withdraw removes the entry, its scores, and winner rows and reviews pointing at it", () => {
    const e = fresh();
    const entries = enter(e, {}, ALICE);
    const id = subOf(entries, ALICE).id;
    entries[ALICE] = score(
      e,
      entries[ALICE],
      JUDGE,
      { submissionId: id, score: 7, note: "" },
      open,
    );
    const ev = setWinners(
      e,
      entries,
      ORG,
      { winners: [{ submissionId: id, prizeId: "second" }] },
      false,
      open,
    );
    const left = withdraw(ev, entries[ALICE], open);
    expect(left.submission).toBeNull();
    expect(left.scores).toHaveLength(0);
    const cleaned = forgetSubmission(ev, id, open);
    expect(cleaned.winners).toHaveLength(0);
    expect(() => withdraw(ev, left, open)).toThrow("no entry");
  });

  it("judging: judges and organisers score, builders cannot; one score per judge", () => {
    const e = fresh();
    const entries = enter(e, {}, ALICE);
    const id = subOf(entries, ALICE).id;
    let a = entries[ALICE];
    expect(() => score(e, a, BOB, { submissionId: id, score: 9, note: "" }, open)).toThrow(
      RuleError,
    );
    a = score(e, a, JUDGE, { submissionId: id, score: 6, note: "ok" }, open);
    a = score(e, a, JUDGE, { submissionId: id, score: 8, note: "better" }, open);
    a = score(e, a, ORG, { submissionId: id, score: 10, note: "" }, open);
    expect(a.scores).toHaveLength(2);
    const view = viewFor(e, { [ALICE]: a }, JUDGE, open)!;
    expect(view.summaries[id]).toEqual({ average: 9, count: 2 });
  });
});

describe("the contract address", () => {
  it("is required by default, and for events made before the setting", async () => {
    const e = fresh();
    expect(e.requireContract).toBe(true);
    const entries = enter(e, {}, ALICE);
    expect(() =>
      submit(e, entries[ALICE], ALICE, entry({ contract: "" }), open, ids, noCtx(entries)),
    ).toThrow("deployed contract");
    // A stored event without the field reads as requiring one.
    const { normaliseEvent } = await import("./model");
    const { requireContract: _r, ...old } = e;
    expect(normaliseEvent(old as HackEvent).requireContract).toBe(true);
  });

  it("can be optional, if the entry links its app or repository instead", () => {
    const e = fresh({ requireContract: false });
    let entries = enter(e, {}, ALICE, { contract: "" });
    expect(subOf(entries, ALICE).contract).toBe("");
    entries = enter(e, entries, BOB, {
      contract: "",
      appUrl: "",
      repoUrl: "https://git.example/b",
    });
    expect(subOf(entries, BOB).repoUrl).toBe("https://git.example/b");
    expect(() =>
      submit(
        e,
        register(e, null, CAROL, {}, open - 1, entryStats(entries)),
        CAROL,
        entry({ contract: "", appUrl: "", repoUrl: "" }),
        open,
        ids,
        noCtx(entries),
      ),
    ).toThrow("live app or your repository");
    // A contract is still welcome.
    entries = enter(e, entries, CAROL, { contract: CAROL });
    expect(subOf(entries, CAROL).contract).toBe(CAROL.toLowerCase());
  });

  it("an entry without one holds no contract", async () => {
    const dir = mkdtempSync(join(tmpdir(), "contract-"));
    const store = diskDocStore(dir);
    await holdContract(store, "ev-none", 1983, "", ALICE);
    await holdContract(store, "ev-none", 1983, "", BOB);
    await releaseContract(store, "ev-none", 1983, "", ALICE);
    expect(await store.get("events/ev-none/contracts/1983-")).toBeNull();
  });
});

describe("organisers and judges do not enter their own event", () => {
  it("cannot register, join a team or submit", () => {
    const e = fresh({ organisers: [BOB] });
    for (const who of [ORG, BOB, JUDGE]) {
      expect(() => register(e, null, who, {}, open, entryStats({}))).toThrow("so you can't enter");
      expect(() =>
        submit(e, { id: who } as Entry, who, entry({ contract: who }), open, ids, noCtx()),
      ).toThrow("so you can't enter");
    }
    // Invited to a team: still refused.
    let entries = enter(e, {}, ALICE);
    entries[ALICE.toLowerCase()] = register(
      e,
      entries[ALICE.toLowerCase()],
      ALICE,
      { team: "Lenders", invite: [JUDGE] },
      open,
      entryStats(entries),
    );
    expect(() =>
      acceptInvite(e, null, entries[ALICE.toLowerCase()], JUDGE, open, entryStats(entries)),
    ).toThrow("You judge this event");
    // Someone else still can.
    entries = enter(e, entries, CAROL, { contract: CAROL });
    expect(subOf(entries, CAROL).title).toBe("QIE Lend");
  });

  it("a judge cannot score an entry they are on", () => {
    // Made a judge after joining Alice's team (an edit later in the event).
    const before = fresh();
    let entries = enter(before, {}, ALICE);
    entries[ALICE.toLowerCase()] = register(
      before,
      entries[ALICE.toLowerCase()],
      ALICE,
      { team: "Lenders", invite: [CAROL] },
      open,
      entryStats(entries),
    );
    const joined = acceptInvite(
      before,
      null,
      entries[ALICE.toLowerCase()],
      CAROL,
      open,
      entryStats(entries),
    );
    entries = {
      ...entries,
      [ALICE.toLowerCase()]: joined.captain,
      [CAROL.toLowerCase()]: joined.mine,
    };
    const e = { ...before, judges: [...before.judges, CAROL.toLowerCase()] };
    const sub = subOf(entries, ALICE);
    const scoreIt = (who: string) =>
      score(
        e,
        entries[ALICE.toLowerCase()],
        who,
        { submissionId: sub.id, score: 9, note: "" },
        closed,
      );
    expect(() => scoreIt(CAROL)).toThrow("an entry you're on");
    expect(scoreIt(JUDGE).scores.map((x) => x.judge)).toEqual([JUDGE.toLowerCase()]);
  });
});

describe("teams", () => {
  it("only teammates who accept count; the entrant cannot add them by typing", () => {
    const e = fresh();
    let entries = enter(e, {}, ALICE, { members: [BOB, CAROL], team: "Lenders" });
    expect(entries[ALICE].team.invited).toEqual([BOB, CAROL]);
    expect(teamOf(entries[ALICE])).toEqual([ALICE]);
    expect(viewFor(e, entries, JUDGE, open)!.submissions[0].members).toEqual([]);

    const joined = acceptInvite(e, null, entries[ALICE], BOB, open, entryStats(entries));
    entries = { ...entries, [BOB]: joined.mine, [ALICE]: joined.captain };
    expect(teamOf(entries[ALICE])).toEqual([ALICE, BOB]);
    expect(memberOfAnother(entries, BOB)).toBe(ALICE);
    expect(viewFor(e, entries, BOB, open)!.memberOf).toBe(ALICE);
    expect(viewFor(e, entries, CAROL, open)!.invites).toEqual([
      { from: ALICE, team: "Lenders", title: "QIE Lend" },
    ]);

    // Not invited: refused.
    expect(() => acceptInvite(e, null, entries[ALICE], DAVE, open, entryStats(entries))).toThrow(
      "no invitation",
    );
    // A member does not enter separately.
    expect(() =>
      submit(e, entries[BOB], BOB, entry({ contract: BOB }), open, ids, {
        stats: entryStats(entries),
        memberOf: memberOfAnother(entries, BOB),
      }),
    ).toThrow("another entrant's team");
  });

  it("someone with their own entry cannot join another team", () => {
    const e = fresh();
    let entries = enter(e, {}, ALICE, { members: [BOB] });
    entries = enter(e, entries, BOB, { contract: BOB });
    expect(() =>
      acceptInvite(e, entries[BOB], entries[ALICE], BOB, open, entryStats(entries)),
    ).toThrow("own entry");
  });

  it("removing an invitation removes the teammate; leaving clears both sides", () => {
    const e = fresh();
    let entries = enter(e, {}, ALICE, { members: [BOB] });
    const j = acceptInvite(e, null, entries[ALICE], BOB, open, entryStats(entries));
    entries = { ...entries, [BOB]: j.mine, [ALICE]: j.captain };
    entries = enter(e, entries, ALICE, { members: [] });
    expect(entries[ALICE].team.accepted).toEqual([]);
    expect(memberOfAnother(entries, BOB)).toBeNull();

    entries = enter(e, entries, ALICE, { members: [BOB] });
    const again = acceptInvite(e, entries[BOB], entries[ALICE], BOB, open, entryStats(entries));
    entries = { ...entries, [BOB]: again.mine, [ALICE]: again.captain };
    const left = leaveTeam(entries[BOB], entries[ALICE], BOB);
    expect(left.mine!.memberOf).toBeNull();
    expect(left.captain!.team.invited).toEqual([]);
    expect(left.captain!.team.accepted).toEqual([]);
  });

  it("registering with a team sends invitations", () => {
    const e = fresh();
    const reg = register(e, null, ALICE, { team: "A", invite: [BOB, ALICE] }, open, entryStats({}));
    expect(reg.team).toEqual({ name: "A", invited: [BOB], accepted: [] });
    expect(reg.submission).toBeNull();
  });
});

describe("teams do not nest", () => {
  it("a teammate cannot lead a team, and nobody can join a teammate's team", () => {
    const e = fresh();
    let entries = enter(e, {}, ALICE, { members: [BOB] });
    const j = acceptInvite(e, null, entries[ALICE], BOB, open, entryStats(entries));
    entries = { ...entries, [BOB]: j.mine, [ALICE]: j.captain };
    expect(() =>
      register(e, entries[BOB], BOB, { team: "", invite: [CAROL] }, open, entryStats(entries)),
    ).toThrow("another entrant's team");
    const bobAsCaptain = { ...entries[BOB], team: { name: "", invited: [CAROL], accepted: [] } };
    expect(() => acceptInvite(e, null, bobAsCaptain, CAROL, open, entryStats(entries))).toThrow(
      "joined another team",
    );
  });

  it("a teammate the captain took off is on no team: free to join another or lead their own", () => {
    const e = fresh();
    let entries = enter(e, {}, ALICE, { members: [BOB] });
    const j = acceptInvite(e, null, entries[ALICE], BOB, open, entryStats(entries));
    entries = { ...entries, [BOB]: j.mine, [ALICE]: j.captain };
    // Alice takes Bob off; Bob's own entry still points at her (stale).
    entries = enter(e, entries, ALICE, { members: [] });
    expect(entries[BOB].memberOf).toBe(ALICE);
    expect(memberOfAnother(entries, BOB)).toBeNull();
    const view = viewFor(e, entries, CAROL, open)!;
    expect(view.participants.map((x) => x.id)).toContain(BOB);

    // Bob leads his own team.
    const lead = memberOfAnother(entries, BOB);
    const own = register(
      e,
      entries[BOB],
      BOB,
      { team: "B", invite: [CAROL] },
      open,
      entryStats(entries),
      lead,
    );
    expect(own.memberOf).toBeNull();
    expect(own.team.invited).toEqual([CAROL]);

    // Or joins Carol's, even though Carol's own entry also has a stale pointer.
    entries = enter(e, entries, CAROL, { contract: CAROL, members: [BOB] });
    entries = { ...entries, [CAROL]: { ...entries[CAROL], memberOf: ALICE } };
    const leads = { mine: lead, captain: memberOfAnother(entries, CAROL) };
    const joined = acceptInvite(
      e,
      entries[BOB],
      entries[CAROL],
      BOB,
      open,
      entryStats(entries),
      leads,
    );
    expect(joined.mine.memberOf).toBe(CAROL);
    expect(joined.captain.memberOf).toBeNull();
    expect(joined.captain.team.accepted).toEqual([BOB]);
    // A live place on a team still counts.
    entries = { ...entries, [BOB]: joined.mine, [CAROL]: joined.captain };
    expect(() =>
      register(
        e,
        entries[BOB],
        BOB,
        { team: "", invite: [ALICE] },
        open,
        entryStats(entries),
        memberOfAnother(entries, BOB),
      ),
    ).toThrow("another entrant's team");
  });
});

describe("registration window", () => {
  // Registration closes two days in; submissions close after seven.
  const closes = T0 + 2 * DAY;
  const windowed = (over: Record<string, unknown> = {}) =>
    fresh({ registrationEndsAt: closes, ...over });
  const before = T0 + DAY;
  const after = T0 + 3 * DAY;

  it("validates registrationEndsAt: on or before the deadline, after creation", () => {
    expect(input({ registrationEndsAt: T0 + 7 * DAY }).registrationEndsAt).toBe(T0 + 7 * DAY);
    expect(input().registrationEndsAt).toBeUndefined();
    const late = eventInputSchema.safeParse({ ...input(), registrationEndsAt: T0 + 8 * DAY });
    expect(late.success).toBe(false);
    expect(late.error!.issues[0].path).toEqual(["registrationEndsAt"]);
    expect(late.error!.issues[0].message).toContain("on or before the submission deadline");
    // Before the event exists: refused when creating and when editing.
    expect(() => createEvent(input({ registrationEndsAt: T0 - DAY }), ORG, T0, "x-0001")).toThrow(
      "after the event is created",
    );
    const e = fresh();
    expect(() =>
      editEvent(e, input({ registrationEndsAt: T0 - 2 * DAY }), ORG, before, entryStats({})),
    ).toThrow("after the event was created");
  });

  it("without registrationEndsAt, registration closes at the deadline (as before)", () => {
    const e = fresh();
    expect(registrationClosesAt(e)).toBe(e.deadline);
    expect(registrationIsOpen(e, T0 - 1)).toBe(true); // published, not started
    expect(registrationIsOpen(e, closed - 2 * DAY)).toBe(true);
    expect(registrationIsOpen(e, e.deadline)).toBe(false);
    expect(registrationIsOpen({ ...e, published: false }, before)).toBe(false);
    expect(() => register(e, null, ALICE, {}, T0 + 6 * DAY, entryStats({}))).not.toThrow();
    expect(() => register(e, null, ALICE, {}, closed, entryStats({}))).toThrow(
      "Registration closed on Jan 22, 2027, 08:00 UTC.",
    );
  });

  it("with registrationEndsAt, registration closes then; the edit can clear it", () => {
    const e = windowed();
    expect(registrationClosesAt(e)).toBe(closes);
    expect(() => register(e, null, ALICE, {}, before, entryStats({}))).not.toThrow();
    expect(() => register(e, null, ALICE, {}, after, entryStats({}))).toThrow(
      "Registration closed on Jan 17, 2027, 08:00 UTC.",
    );
    expect(viewFor(e, {}, ALICE, before)!.registrationOpen).toBe(true);
    expect(viewFor(e, {}, ALICE, after)!.registrationOpen).toBe(false);
    const cleared = editEvent(e, input(), ORG, after, entryStats({}));
    expect(cleared.registrationEndsAt).toBeUndefined();
    expect(registrationIsOpen(cleared, after)).toBe(true);
  });

  it("refuses a submission from someone who never registered, before and after the close", () => {
    const e = windowed();
    expect(() => submit(e, null, ALICE, entry(), before, ids, noCtx())).toThrow(
      "Register for this hackathon first.",
    );
    expect(() => submit(e, null, ALICE, entry(), after, ids, noCtx())).toThrow(
      "Registration for this hackathon closed on Jan 17, 2027, 08:00 UTC, so you can't submit.",
    );
    // Without a window of its own, the close is the deadline, when submissions
    // close anyway.
    expect(() => submit(fresh(), null, ALICE, entry(), before, ids, noCtx())).toThrow(
      "Register for this hackathon first.",
    );
  });

  it("someone who registered in time submits and edits after the close, until the deadline", () => {
    const e = windowed();
    let entries: Entries = { [ALICE]: register(e, null, ALICE, {}, before, entryStats({})) };
    entries = enter(e, entries, ALICE, {}, after);
    expect(subOf(entries, ALICE).title).toBe("QIE Lend");
    entries = enter(e, entries, ALICE, { title: "QIE Lend v2" }, after + DAY);
    expect(subOf(entries, ALICE).title).toBe("QIE Lend v2");
    expect(() => enter(e, entries, ALICE, { title: "Too late" }, closed)).toThrow("closed");
    // New teammates cannot be invited once nobody new can join.
    expect(() => enter(e, entries, ALICE, { members: [BOB] }, after)).toThrow(
      "new teammates can't be invited",
    );
  });

  it("joining a team after registration closes is refused, before it is not", () => {
    const e = windowed();
    const captain = register(e, null, ALICE, { team: "A", invite: [BOB, CAROL] }, before, {
      ...entryStats({}),
    });
    const entries: Entries = { [ALICE]: captain };
    expect(() => acceptInvite(e, null, captain, BOB, before, entryStats(entries))).not.toThrow();
    expect(() => acceptInvite(e, null, captain, CAROL, after, entryStats(entries))).toThrow(
      "Registration closed on",
    );
  });

  it("the list knows when registration closes", () => {
    const e = windowed();
    const s = summarise(e, { participants: 0, entries: 0 });
    expect(s.registrationEndsAt).toBe(closes);
    expect(listItem(s, before)).toMatchObject({
      registrationEndsAt: closes,
      registrationOpen: true,
    });
    expect(listItem(s, after)).toMatchObject({ phase: "open", registrationOpen: false });
    expect(listItem(summarise(fresh(), { participants: 0, entries: 0 }), before)).toMatchObject({
      registrationEndsAt: null,
      registrationOpen: true,
    });
  });
});

describe("bounties", () => {
  const bounty = (over = {}) =>
    createEvent(
      input({
        kind: "bounty",
        tracks: [],
        prizes: [{ id: "reward", label: "Reward", amount: "100", currency: "QUSDC" }],
        ...over,
      }),
      ORG,
      T0 - DAY,
      "bounty-0001",
    );
  const claims = (e: HackEvent) => {
    let entries = enter(e, {}, ALICE, { track: "" }, open);
    entries = enter(e, entries, BOB, { contract: BOB, track: "" }, open + 1000);
    return entries;
  };

  it("the first valid claim wins: earlier claims are reviewed first, one acceptance", () => {
    let e = bounty();
    const entries = claims(e);
    const a = subOf(entries, ALICE);
    const b = subOf(entries, BOB);
    const accept = (id: string) => ({ submissionId: id, status: "accepted" as const, note: "" });
    expect(() => reviewClaim(e, entries, ORG, accept(b.id), open)).toThrow("earlier claim");
    expect(() => reviewClaim(e, entries, ALICE, accept(a.id), open)).toThrow(RuleError);
    e = reviewClaim(e, entries, ORG, accept(a.id), open);
    expect(() => reviewClaim(e, entries, ORG, accept(b.id), open)).toThrow("already accepted");
    // New claims are refused once it is claimed.
    expect(() =>
      submit(e, null, CAROL, entry({ contract: CAROL, track: "" }), open, ids, noCtx(entries)),
    ).toThrow("claimed");
    // Builders see their claim's status.
    expect(viewFor(e, entries, ALICE, open)!.mine!.claim!.status).toBe("accepted");
    expect(viewFor(e, entries, BOB, open)!.mine!.claim!.status).toBe("pending");
  });

  it("a bounty that pays several accepts more than one; edits put a claim back to pending", () => {
    let e = bounty({ multipleWinners: true });
    let entries = claims(e);
    const a = subOf(entries, ALICE);
    const b = subOf(entries, BOB);
    e = reviewClaim(e, entries, ORG, { submissionId: a.id, status: "accepted", note: "" }, open);
    e = reviewClaim(e, entries, ORG, { submissionId: b.id, status: "accepted", note: "" }, open);
    entries = enter(
      e,
      entries,
      BOB,
      { contract: BOB, track: "", title: "Changed claim" },
      open + 5000,
    );
    expect(
      viewFor(e, entries, ORG, open)!.submissions.find((s) => s.id === b.id)!.claim!.status,
    ).toBe("pending");
  });

  it("only accepted claims win, and a bounty can be awarded while it is open", () => {
    let e = bounty();
    const entries = claims(e);
    const a = subOf(entries, ALICE);
    const pick = { winners: [{ submissionId: a.id, prizeId: "reward" }] };
    expect(() => setWinners(e, entries, ORG, pick, true, open)).toThrow("Accept the claim");
    e = reviewClaim(e, entries, ORG, { submissionId: a.id, status: "accepted", note: "" }, open);
    e = setWinners(e, entries, ORG, pick, true, open);
    expect(e.winnersPublishedAt).toBe(open);
    expect(e.winners[0]).toMatchObject({ amount: "100", currency: "QUSDC", chainId: 1990 });
  });
});

describe("winners and payouts", () => {
  const judged = () => {
    const e = fresh();
    let entries = enter(e, {}, ALICE);
    entries = enter(e, entries, BOB, { contract: BOB, track: "" });
    return { e, entries, a: subOf(entries, ALICE), b: subOf(entries, BOB) };
  };
  const payout = (txHash: string, chainId = 1990) => ({
    txHash,
    chainId,
    verified: true as const,
    blockTime: closed,
    at: closed,
  });

  it("terms come from the prize, never the request; unknown prizes and duplicates are refused", () => {
    const { e, entries, a } = judged();
    const ev = setWinners(
      e,
      entries,
      ORG,
      { winners: [{ submissionId: a.id, prizeId: "defi" }] },
      false,
      open,
    );
    expect(ev.winners[0]).toMatchObject({
      id: winnerId(a.id, "defi"),
      amount: "200.5",
      currency: "QIE",
      chainId: 1990,
    });
    expect(() =>
      setWinners(
        e,
        entries,
        ORG,
        { winners: [{ submissionId: a.id, prizeId: "nope" }] },
        false,
        open,
      ),
    ).toThrow("not one of this event's prizes");
    expect(() =>
      setWinners(
        e,
        entries,
        ORG,
        {
          winners: [
            { submissionId: a.id, prizeId: "defi" },
            { submissionId: a.id, prizeId: "defi" },
          ],
        },
        false,
        open,
      ),
    ).toThrow("twice");
    expect(() => setWinners(e, entries, ALICE, { winners: [] }, false, open)).toThrow(RuleError);
    expect(() =>
      setWinners(
        e,
        entries,
        ORG,
        { winners: [{ submissionId: a.id, prizeId: "defi" }] },
        true,
        open,
      ),
    ).toThrow("once submissions have closed");
  });

  it("payouts: only after publishing, on the prize's network, attached by winner id", () => {
    const { e, entries, a, b } = judged();
    const pick = {
      winners: [
        { submissionId: a.id, prizeId: "second" },
        { submissionId: b.id, prizeId: "defi" },
      ],
    };
    const draft = setWinners(e, entries, ORG, pick, false, open);
    expect(() => recordPayout(draft, ORG, winnerId(b.id, "defi"), payout("0xaa"))).toThrow(
      "Publish the winners",
    );
    let ev = setWinners(e, entries, ORG, pick, true, closed);
    expect(() => recordPayout(ev, ORG, winnerId(b.id, "defi"), payout("0xaa", 1983))).toThrow(
      "different network",
    );
    expect(() => recordPayout(ev, ALICE, winnerId(b.id, "defi"), payout("0xaa"))).toThrow(
      RuleError,
    );
    ev = recordPayout(ev, ORG, winnerId(b.id, "defi"), payout("0xaa"));
    // The payout is on Bob's row whatever the order of the list.
    expect(ev.winners.find((w) => w.submissionId === b.id)!.payout?.txHash).toBe("0xaa");
    expect(ev.winners.find((w) => w.submissionId === a.id)!.payout).toBeUndefined();
    expect(() => recordPayout(ev, ORG, winnerId(a.id, "second"), payout("0xAA"))).toThrow(
      "already recorded",
    );
    expect(() => recordPayout(ev, ORG, winnerId(b.id, "defi"), payout("0xbb"))).toThrow(
      "already recorded as paid",
    );
    expect(() => setWinners(ev, entries, ORG, pick, false, closed)).toThrow("already published");
  });

  it("USDT prizes are not recorded here", () => {
    const { e, entries, a } = judged();
    const ev = setWinners(
      e,
      entries,
      ORG,
      { winners: [{ submissionId: a.id, prizeId: "first" }] },
      true,
      closed,
    );
    expect(() => recordPayout(ev, ORG, winnerId(a.id, "first"), payout("0xcc"))).toThrow("USDT");
  });
});

describe("what each viewer sees", () => {
  it("entries, scores, registrations and drafts", () => {
    const e = fresh();
    let entries = enter(e, {}, ALICE);
    entries = {
      ...entries,
      [BOB]: register(e, null, BOB, { team: "", invite: [] }, open, entryStats(entries)),
    };
    // Before the deadline: builders see only their own entry, no scores.
    const bob = viewFor(e, entries, BOB, open)!;
    expect(bob.submissions).toHaveLength(0);
    // How many have submitted is for the organisers and judges while builds
    // are private; public once they share the builds.
    expect(bob.entryCount).toBeNull();
    expect(viewFor(e, entries, JUDGE, open)!.entryCount).toBe(1);
    expect(viewFor(e, entries, ORG, open)!.entryCount).toBe(1);
    expect(viewFor({ ...e, entriesPublic: true }, entries, BOB, open)!.entryCount).toBe(1);
    expect(listItem(summarise(e, { participants: 2, entries: 1 }), open).entries).toBeNull();
    expect(
      listItem(summarise({ ...e, entriesPublic: true }, { participants: 2, entries: 1 }), open)
        .entries,
    ).toBe(1);
    expect(bob.participantCount).toBe(2);
    expect(bob.registrations).toHaveLength(0);
    expect(bob.registered).toBe(true);
    expect(bob.role).toBe("builder");
    expect(viewFor(e, entries, ALICE, open)!.mine?.title).toBe("QIE Lend");
    expect(viewFor(e, entries, JUDGE, open)!.submissions).toHaveLength(1);
    expect(viewFor(e, entries, ORG, open)!.registrations).toHaveLength(2);
    // Private after the deadline too, until the organisers make them public.
    expect(viewFor(e, entries, null, closed)!.submissions).toHaveLength(0);
    expect(viewFor(e, entries, null, closed)!.entriesPublic).toBe(false);
    // Public shows shortlisted builds only, never ones just submitted.
    const shown = setEntriesVisibility(e, ORG, true, closed);
    expect(viewFor(shown, entries, null, closed)!.submissions).toHaveLength(0);
    const short = setBuildStatus(
      shown,
      entries,
      ORG,
      { submissionId: subOf(entries, ALICE).id, status: "shortlisted" },
      closed,
    );
    expect(viewFor(short, entries, null, closed)!.submissions).toHaveLength(1);
    expect(viewFor(short, entries, BOB, open)!.submissions).toHaveLength(1);
    // Drafts stay hidden.
    expect(viewFor({ ...e, published: false }, entries, BOB, open)).toBeNull();
    expect(viewFor({ ...e, published: false }, entries, ORG, open)?.role).toBe("organiser");
    // Server-only fields never leave.
    const v = viewFor({ ...e, createKey: "secret-key-0001" }, entries, ORG, open)!;
    expect(v.createKey).toBeUndefined();
    expect(v.claims).toBeUndefined();
  });
});

describe("builds visibility", () => {
  const two = () => {
    const e = fresh();
    let entries = enter(e, {}, ALICE);
    entries = enter(e, entries, BOB, { contract: BOB, track: "" });
    return { e, entries };
  };
  const titles = (v: ReturnType<typeof viewFor>) => v!.submissions.map((s) => s.entrant);

  it("is private by default, before and after the deadline", () => {
    const { e, entries } = two();
    expect(e.entriesPublic).toBeUndefined();
    for (const at of [open, closed]) {
      expect(titles(viewFor(e, entries, null, at))).toEqual([]);
      expect(titles(viewFor(e, entries, CAROL, at))).toEqual([]);
      // Each builder sees their own.
      expect(titles(viewFor(e, entries, ALICE, at))).toEqual([ALICE]);
      expect(titles(viewFor(e, entries, BOB, at))).toEqual([BOB]);
    }
  });

  it("a teammate sees their team's entry", () => {
    const e = fresh();
    let entries = enter(e, {}, ALICE, { members: [CAROL] });
    const r = acceptInvite(e, null, entries[ALICE], CAROL, open, entryStats(entries));
    entries = { ...entries, [ALICE]: r.captain, [CAROL]: r.mine };
    expect(titles(viewFor(e, entries, CAROL, closed))).toEqual([ALICE]);
  });

  it("organisers and judges see all", () => {
    const { e, entries } = two();
    expect(titles(viewFor(e, entries, ORG, open)).sort()).toEqual([ALICE, BOB].sort());
    expect(titles(viewFor(e, entries, JUDGE, closed)).sort()).toEqual([ALICE, BOB].sort());
  });

  it("made public, everyone sees the shortlisted ones; made private again, they go", () => {
    const { e, entries } = two();
    const listed = [ALICE, BOB].reduce(
      (ev, who) =>
        setBuildStatus(
          ev,
          entries,
          ORG,
          { submissionId: subOf(entries, who).id, status: "shortlisted" },
          closed,
        ),
      e,
    );
    const shown = setEntriesVisibility(listed, ORG, true, closed);
    expect(shown.entriesPublic).toBe(true);
    expect(titles(viewFor(shown, entries, null, closed))).toHaveLength(2);
    expect(titles(viewFor(shown, entries, CAROL, open))).toHaveLength(2);
    const hidden = setEntriesVisibility(shown, ORG, false, closed + 1);
    expect(titles(viewFor(hidden, entries, null, closed))).toEqual([]);
  });

  it("only organisers choose; external events have no builds here", () => {
    const { e } = two();
    expect(() => setEntriesVisibility(e, JUDGE, true, closed)).toThrow("organisers");
    expect(() => setEntriesVisibility(e, ALICE, true, closed)).toThrow(RuleError);
    const ext = fresh({
      external: { organiser: "Elsewhere", officialUrl: "https://elsewhere.example" },
    });
    expect(() => setEntriesVisibility(ext, ORG, true, closed)).toThrow("Elsewhere");
  });

  it("published winners are shown, the rest stay private", () => {
    const { e, entries } = two();
    const a = subOf(entries, ALICE);
    const won = setWinners(
      e,
      entries,
      ORG,
      { winners: [{ submissionId: a.id, prizeId: "first" }] },
      true,
      closed,
    );
    expect(titles(viewFor(won, entries, null, closed))).toEqual([ALICE]);
  });
});

describe("build status", () => {
  const two = () => {
    const e = fresh();
    let entries = enter(e, {}, ALICE);
    entries = enter(e, entries, BOB, { contract: BOB, track: "" });
    return { e, entries, a: subOf(entries, ALICE), b: subOf(entries, BOB) };
  };
  const statusOf = (v: ReturnType<typeof viewFor>, id: string) =>
    v!.submissions.find((s) => s.id === id)?.status;

  it("starts as SUBMITTED", () => {
    const { e, entries, a } = two();
    expect(buildStatus(e, a)).toBe("submitted");
    expect(viewFor(e, entries, ALICE, open)!.mine!.status).toBe("submitted");
  });

  it("organisers shortlist and undo; builders and judges cannot", () => {
    const { e, entries, a } = two();
    const input = { submissionId: a.id, status: "shortlisted" as const };
    expect(() => setBuildStatus(e, entries, ALICE, input, open)).toThrow("organisers");
    expect(() => setBuildStatus(e, entries, JUDGE, input, open)).toThrow(RuleError);
    const short = setBuildStatus(e, entries, ORG, input, open);
    expect(buildStatus(short, a)).toBe("shortlisted");
    // The team sees its status; raw records stay on the server.
    const mine = viewFor(short, entries, ALICE, open)!;
    expect(mine.mine!.status).toBe("shortlisted");
    expect(mine.statuses).toBeUndefined();
    const back = setBuildStatus(short, entries, ORG, { ...input, status: "submitted" }, open);
    expect(buildStatus(back, a)).toBe("submitted");
    expect(() =>
      setBuildStatus(e, entries, ORG, { submissionId: "nope", status: "shortlisted" }, open),
    ).toThrow("No such build");
  });

  it("WINNER comes from the published winners, not a stored status", () => {
    const { e, entries, a, b } = two();
    expect(() =>
      setBuildStatus(e, entries, ORG, { submissionId: a.id, status: "winner" }, open),
    ).toThrow("judging page");
    const short = setBuildStatus(
      e,
      entries,
      ORG,
      { submissionId: a.id, status: "shortlisted" },
      open,
    );
    // Picked but not published: still shortlisted.
    const draft = setWinners(
      short,
      entries,
      ORG,
      { winners: [{ submissionId: a.id, prizeId: "first" }] },
      false,
      closed,
    );
    expect(buildStatus(draft, a)).toBe("shortlisted");
    const won = setWinners(
      short,
      entries,
      ORG,
      { winners: [{ submissionId: a.id, prizeId: "first" }] },
      true,
      closed,
    );
    expect(buildStatus(won, a)).toBe("winner");
    expect(buildStatus(won, b)).toBe("submitted");
    expect(statusOf(viewFor(won, entries, null, closed), a.id)).toBe("winner");
    expect(() =>
      setBuildStatus(won, entries, ORG, { submissionId: a.id, status: "submitted" }, closed),
    ).toThrow("published winner");
  });

  it("public builds show with their status; private ones only to the team", () => {
    const { e, entries, a, b } = two();
    const short = setBuildStatus(
      e,
      entries,
      ORG,
      { submissionId: a.id, status: "shortlisted" },
      open,
    );
    expect(viewFor(short, entries, CAROL, closed)!.submissions).toEqual([]);
    const shown = setEntriesVisibility(short, ORG, true, closed);
    const v = viewFor(shown, entries, CAROL, closed);
    expect(statusOf(v, a.id)).toBe("shortlisted");
    // Only submitted: not shown to the public.
    expect(statusOf(v, b.id)).toBeUndefined();
  });

  it("a withdrawn build forgets its status", () => {
    const { e, entries, a } = two();
    const short = setBuildStatus(
      e,
      entries,
      ORG,
      { submissionId: a.id, status: "shortlisted" },
      open,
    );
    expect(forgetSubmission(short, a.id, open).statuses).toEqual({});
  });
});

// --- the store ------------------------------------------------------------------

describe("store", () => {
  const store = diskDocStore(mkdtempSync(join(tmpdir(), "hack-store-")));

  it("spreads entries over shards and reads them all back", async () => {
    // Account ids and wallets both spread over the shards.
    const used = new Set(Array.from({ length: 200 }, (_, i) => shardOf(`u_${i.toString(36)}`)));
    expect(used.size).toBe(SHARDS);
    expect(shardOf(ALICE.toUpperCase().replace("0X", "0x"))).toBe(shardOf(ALICE));
    const e = fresh();
    for (const w of [ALICE, BOB, CAROL]) {
      await updateEntry(store, e.id, w, e.maxEntries, (cur) =>
        register(e, cur, w, { team: "", invite: [] }, open, entryStats({})),
      );
    }
    expect(Object.keys(await readEntries(store, e.id)).sort()).toEqual([ALICE, BOB, CAROL]);
    await updateEntry(store, e.id, BOB, e.maxEntries, () => null);
    expect(Object.keys(await readEntries(store, e.id)).sort()).toEqual([ALICE, CAROL]);
  });

  it("caps each shard, so an entry document cannot grow without bound", async () => {
    expect(shardCap(16)).toBe(10);
    const e = { ...fresh(), id: "cap-test-0001", maxEntries: 1 };
    const cap = shardCap(1);
    // Participants that all land in one shard.
    const wallets: string[] = [];
    for (let i = 0; wallets.length < cap + 1; i++) {
      const id = `u_cap${i}`;
      if (shardOf(id) === 0) wallets.push(id);
    }
    for (const w of wallets.slice(0, cap)) {
      await updateEntry(store, e.id, w, e.maxEntries, () => ({
        id: w,
        wallet: null,
        registeredAt: 1,
        team: { name: "", invited: [], accepted: [] },
        memberOf: null,
        submission: null,
        scores: [],
      }));
    }
    await expect(
      updateEntry(store, e.id, wallets[cap], e.maxEntries, () => ({}) as Entry),
    ).rejects.toThrow("full");
  });

  it("one entrant per contract", async () => {
    await holdContract(store, "c-0001", 1983, CONTRACT, ALICE);
    await holdContract(store, "c-0001", 1983, CONTRACT, ALICE);
    await expect(holdContract(store, "c-0001", 1983, CONTRACT, BOB)).rejects.toThrow(
      "already in another entry",
    );
    await releaseContract(store, "c-0001", 1983, CONTRACT, ALICE);
    await holdContract(store, "c-0001", 1983, CONTRACT, BOB);
  });

  it("one transaction backs one prize across every event", async () => {
    const tx = `0x${"ab".repeat(32)}`;
    const release = await reservePayoutTx(store, 1990, tx, "event-a", "w1", 1);
    expect(release).not.toBeNull();
    // A duplicate request for the same prize gets no release: it cannot give
    // back the first request's reservation.
    expect(await reservePayoutTx(store, 1990, tx, "event-a", "w1", 2)).toBeNull();
    await expect(reservePayoutTx(store, 1990, tx, "event-b", "w1", 3)).rejects.toThrow(
      "another prize",
    );
    await expect(
      reservePayoutTx(store, 1990, tx.toUpperCase().replace("0X", "0x"), "event-a", "w2", 3),
    ).rejects.toThrow("another prize");
    // A recording that failed releases it (only the request that reserved).
    await release!();
    await reservePayoutTx(store, 1990, tx, "event-b", "w1", 4);
  });

  it("creating twice with the same retry key keeps one event", async () => {
    const e = createEvent(input(), ORG, T0, "dup-0001", "retry-key-0001");
    await insertEvent(store, e);
    const again = await insertEvent(store, { ...e, updatedAt: T0 + 1 });
    expect(again.updatedAt).toBe(T0);
    await expect(insertEvent(store, { ...e, createKey: "other-key-0001" })).rejects.toThrow(
      "already exists",
    );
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
  for (const w of [ORG, JUDGE, ALICE, BOB, CAROL, DAVE]) await personaOf(w);
});
// Each persona is a confirmed DevStation Hackathons account with its wallet
// linked; requests carry that account's session, as the browser would.
const sessions = new Map<string, { cookie: string; id: string }>();
async function personaOf(w: string) {
  let s = sessions.get(w);
  if (!s) {
    const { userStore, newUserId } = await import("@/lib/users/store.server");
    const { SESSION_COOKIE } = await import("@/lib/users/session.server");
    const { emptyProfile } = await import("@/lib/users/model");
    const users = (await userStore())!;
    const now = Date.now();
    const user = await users.create({
      id: newUserId(),
      email: `${w.toLowerCase()}.${now}@example.com`,
      emailVerified: true,
      name: `Persona ${w.slice(2, 8)}`,
      passwordHash: "x",
      createdAt: now,
      updatedAt: now,
      profile: emptyProfile(),
      sessionEpoch: 1,
    });
    const linked = (await users.linkWallet(user.id, w.toLowerCase(), now))!;
    const token = await users.startSession(linked, now);
    s = { cookie: `${SESSION_COOKIE}=${token}`, id: user.id };
    sessions.set(w, s);
  }
  return s;
}
/** The account id a persona acts as. */
const idOf = async (w: string) => (await personaOf(w)).id;
const cookie = async (w: string) => (await personaOf(w)).cookie;
const post = async (who: string | null, body: unknown) => {
  const res = await api.POST({
    request: new Request("https://console.devstation.online/api/hackathons", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(who ? { cookie: await cookie(who) } : {}),
      },
      body: JSON.stringify(body),
    }),
  });
  return { status: res.status, body: (await res.json()) as Answer };
};
const get = async (who: string | null, query = "") => {
  const res = await api.GET({
    request: new Request(`https://console.devstation.online/api/hackathons${query}`, {
      headers: who ? { cookie: await cookie(who) } : {},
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
    prizes: [
      { id: "main", label: "Main prize", amount: "1.5", currency: "QIE", chainId: 1983 },
      { id: "usdt", label: "USDT prize", amount: "10", currency: "USDT" },
    ],
  };
  let id = "";

  it("asks for a signature before any change", async () => {
    const r = await post(null, { action: "create", event: live });
    expect(r.status).toBe(401);
    expect(r.body.reason).toBe("no_account");
  });

  it("only listed organisers create events; a retried create makes one event", async () => {
    expect((await post(ALICE, { action: "create", event: live })).status).toBe(403);
    const r = await post(ORG, { action: "create", event: live, key: "api-retry-key-01" });
    expect(r.status).toBe(200);
    id = r.body.event.id;
    expect(id).toMatch(/^api-test-hackathon-[0-9a-f]{8}$/);
    expect(r.body.event.createKey).toBeUndefined();
    const again = await post(ORG, { action: "create", event: live, key: "api-retry-key-01" });
    expect(again.body.event.id).toBe(id);
    const list = (await get(ORG)).body;
    expect(list.events.filter((e: Answer) => e.title === live.title)).toHaveLength(1);
    expect(list.canCreate).toBe(true);
    expect((await get(ALICE)).body.canCreate).toBe(false);
  });

  it("lists published events for everyone, from the index", async () => {
    const list = (await get(null)).body.events as Array<Answer>;
    const item = list.find((e) => e.id === id)!;
    expect(item.phase).toBe("open");
    expect(item.prizePool).toEqual([
      { currency: "QIE", amount: "1.5" },
      { currency: "USDT", amount: "10" },
    ]);
  });

  it("a builder registers, then submits; the wallet comes from the session, not the body", async () => {
    const unregistered = await post(ALICE, {
      action: "submit",
      id,
      submission: entry({ contract: ALICE, track: "" }),
    });
    expect(unregistered.status).toBe(409);
    expect(unregistered.body.message).toBe("Register for this hackathon first.");
    expect((await post(ALICE, { action: "register", id })).status).toBe(200);
    expect((await post(BOB, { action: "register", id })).status).toBe(200);
    const r = await post(ALICE, {
      action: "submit",
      id,
      submission: { ...entry({ contract: ALICE, track: "", members: [CAROL] }), wallet: BOB },
    });
    expect(r.status).toBe(200);
    expect(r.body.event.mine.wallet).toBe(ALICE.toLowerCase());
    // Teammates are named by wallet here and stored as their account ids.
    expect(r.body.event.myTeam.invited).toEqual([await idOf(CAROL)]);
  });

  it("explains a refused change; a contract is in one entry only", async () => {
    const r = await post(BOB, {
      action: "submit",
      id,
      submission: entry({ contract: ALICE, track: "" }),
    });
    expect(r.status).toBe(409);
    expect(r.body.message).toContain("already in another entry");
    expect((await post(BOB, { action: "submit", id, submission: { title: "x" } })).status).toBe(
      400,
    );
    // Bob's own contract is fine.
    expect(
      (await post(BOB, { action: "submit", id, submission: entry({ contract: BOB, track: "" }) }))
        .status,
    ).toBe(200);
  });

  it("teammates join by accepting while signed in", async () => {
    expect((await post(DAVE, { action: "join-team", id, captain: ALICE })).status).toBe(404);
    // A judge cannot join a team in the event they judge.
    expect((await post(JUDGE, { action: "join-team", id, captain: ALICE })).status).toBe(403);
    const invited = (await get(CAROL, `?id=${id}`)).body.event;
    expect(invited.invites.map((i: Answer) => i.from)).toEqual([await idOf(ALICE)]);
    const r = await post(CAROL, { action: "join-team", id, captain: ALICE });
    expect(r.status).toBe(200);
    expect(r.body.event.memberOf).toBe(await idOf(ALICE));
    const judgeView = (await get(JUDGE, `?id=${id}`)).body.event;
    const alices = judgeView.submissions.find((s: Answer) => s.wallet === ALICE);
    expect(alices.members).toEqual([await idOf(CAROL)]);
    // Carol is on Alice's team, so she cannot enter on her own.
    const own = await post(CAROL, {
      action: "submit",
      id,
      submission: entry({ contract: CAROL, track: "" }),
    });
    expect(own.status).toBe(409);
    const left = await post(CAROL, { action: "leave-team", id });
    expect(left.body.event.memberOf).toBeNull();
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
    expect((await get(BOB, `?id=${id}&proof=${sub}`)).status).toBe(403);
    expect((await get(JUDGE, `?id=${id}&proof=entry-nope`)).status).toBe(404);
    expect((await get(BOB, `?id=${id}`)).body.event.scores).toEqual([]);
  });

  it("payouts: refused before winners are published, and for USDT prizes", async () => {
    const view = (await get(ORG, `?id=${id}`)).body.event;
    const sub = view.submissions[0].id;
    const saved = await post(ORG, {
      action: "winners",
      id,
      publish: false,
      winners: { winners: [{ submissionId: sub, prizeId: "usdt" }] },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.event.winners[0]).toMatchObject({ amount: "10", currency: "USDT" });
    // The request cannot name an amount or currency.
    const forged = await post(ORG, {
      action: "winners",
      id,
      publish: false,
      winners: { winners: [{ submissionId: sub, prizeId: "main", amount: 999, currency: "QIE" }] },
    });
    expect(forged.body.event.winners[0]).toMatchObject({ amount: "1.5", chainId: 1983 });
    const early = await post(ORG, {
      action: "payout",
      id,
      winner: `${sub}:main`,
      txHash: `0x${"a".repeat(64)}`,
    });
    expect(early.status).toBe(409);
    expect(early.body.message).toContain("Publish the winners");
    // A chainId in the body is not accepted at all.
    expect(
      (
        await post(ORG, {
          action: "payout",
          id,
          winner: `${sub}:main`,
          txHash: `0x${"a".repeat(64)}`,
          chainId: 1983,
        })
      ).status,
    ).toBe(409);
  });

  it("unknown events are 404", async () => {
    expect((await get(null, "?id=nope-0000")).status).toBe(404);
    expect((await post(ALICE, { action: "register", id: "nope-0000" })).status).toBe(404);
  });

  describe("with a registration window", () => {
    afterEach(() => setSystemTime());
    let wid = "";

    it("refuses registrationEndsAt after the deadline", async () => {
      const r = await post(ORG, {
        action: "create",
        event: { ...live, title: "Window Cup", registrationEndsAt: live.deadline + 1 },
      });
      expect(r.status).toBe(400);
      expect(r.body.message).toContain("registrationEndsAt");
    });

    it("lets people register until it closes; after, only the registered submit", async () => {
      const t = Date.now();
      const created = await post(ORG, {
        action: "create",
        event: { ...live, title: "Window Cup", registrationEndsAt: t + 60 * 60_000 },
      });
      expect(created.status).toBe(200);
      wid = created.body.event.id;
      expect(created.body.event.registrationOpen).toBe(true);
      const listed = (await get(null)).body.events.find((e: Answer) => e.id === wid);
      expect(listed.registrationEndsAt).toBe(t + 60 * 60_000);
      const reg = await post(ALICE, {
        action: "register",
        id: wid,
        registration: { team: "Window", invite: [CAROL] },
      });
      expect(reg.status).toBe(200);

      // Two hours on: registration has closed, submissions have not.
      setSystemTime(new Date(t + 2 * 60 * 60_000));
      const late = await post(BOB, { action: "register", id: wid });
      expect(late.status).toBe(409);
      expect(late.body.message).toStartWith("Registration closed on ");
      const join = await post(CAROL, { action: "join-team", id: wid, captain: ALICE });
      expect(join.status).toBe(409);
      expect(join.body.message).toStartWith("Registration closed on ");
      const stranger = await post(BOB, {
        action: "submit",
        id: wid,
        submission: entry({ contract: `0x${"9".repeat(40)}`, track: "" }),
      });
      expect(stranger.status).toBe(409);
      expect(stranger.body.message).toContain("so you can't submit");
      const view = (await get(BOB, `?id=${wid}`)).body.event;
      expect(view.registrationOpen).toBe(false);
      expect(view.registered).toBe(false);
      const ok = await post(ALICE, {
        action: "submit",
        id: wid,
        submission: entry({
          contract: `0x${"8".repeat(40)}`,
          track: "",
          team: "Window",
          members: [CAROL],
        }),
      });
      expect(ok.status).toBe(200);
      expect(ok.body.event.mine.title).toBe("QIE Lend");
    });
  });
});

// --- payout checks on chain (a stand-in client) ---------------------------------------

describe("checkPayout", () => {
  const HASH = `0x${"cd".repeat(32)}` as const;
  const published = 1_900_000_000_000;
  type Over = { value?: bigint; to?: string; time?: number; chainId?: number; from?: string };
  const fake = (over: Over = {}) =>
    ({
      getTransaction: async () => ({
        from: over.from ?? ORG,
        to: over.to ?? ALICE,
        value: over.value ?? 1_500_000_000_000_000_000n,
        chainId: over.chainId ?? 1983,
      }),
      getTransactionReceipt: async () => ({ status: "success", blockNumber: 10n, logs: [] }),
      getBlock: async () => ({
        timestamp: BigInt(Math.floor((over.time ?? published + 1000) / 1000)),
      }),
      readContract: async () => 6,
    }) as unknown as Parameters<typeof import("./payout.server").checkPayout>[1];
  const base = {
    chainId: 1983,
    txHash: HASH,
    payer: ORG,
    recipient: ALICE,
    currency: "QIE" as const,
    amount: "1.5",
    notBefore: published,
  };

  it("accepts a transfer of at least the prize, to the winner, after publishing", async () => {
    const { checkPayout } = await import("./payout.server");
    const r = await checkPayout(base, fake());
    expect(r.ok).toBe(true);
  });

  it("refuses older transfers, other networks, other payers, other recipients and less", async () => {
    const { checkPayout } = await import("./payout.server");
    const msg = async (c: ReturnType<typeof fake>, over = {}) => {
      const r = await checkPayout({ ...base, ...over }, c);
      return r.ok ? "ok" : r.message;
    };
    expect(await msg(fake({ time: published - 60_000 }))).toContain("before the winners");
    expect(await msg(fake({ chainId: 1990 }))).toContain("different network");
    expect(await msg(fake({ from: BOB }))).toContain("different wallet");
    expect(await msg(fake({ to: BOB }))).toContain("did not pay the winner");
    expect(await msg(fake({ value: 1n }))).toContain("less than the prize");
    expect(await msg(fake(), { currency: "USDT" })).toContain("USDT");
    expect(await msg(fake(), { chainId: null })).toContain("Testnet or Mainnet");
  });
});

// --- identity: accounts, not wallets ---------------------------------------------------

describe("participants are opaque ids; wallets are linked for payouts and proofs", () => {
  const U_ANN = "u_ann01";
  const U_BEN = "u_ben02";

  it("an account without a wallet registers, invites by account id, and submits", () => {
    const e = fresh({ judges: [JUDGE, "u_judge9"], organisers: ["u_org77"] });
    expect(e.judges).toContain("u_judge9");
    expect(e.organisers).toContain("u_org77");
    let entries = enter(e, {}, U_ANN, { members: [U_BEN] });
    expect(entries[U_ANN]).toMatchObject({ id: U_ANN, wallet: null });
    expect(subOf(entries, U_ANN).entrant).toBe(U_ANN);
    const j = acceptInvite(e, null, entries[U_ANN], U_BEN, open, entryStats(entries));
    entries = { ...entries, [U_BEN]: j.mine, [U_ANN]: j.captain };
    expect(teamOf(entries[U_ANN])).toEqual([U_ANN, U_BEN]);
    // No wallet linked anywhere: nothing on chain can be attributed to them.
    expect(teamWallets(entries, entries[U_ANN])).toEqual([]);
    entries[U_BEN] = linkWallet(entries[U_BEN], BOB.toUpperCase().replace("0X", "0x"));
    expect(teamWallets(entries, entries[U_ANN])).toEqual([BOB]);
    // A non-wallet is never linked.
    expect(linkWallet(entries[U_ANN], "u_other").wallet).toBeNull();
    const view = viewFor(e, entries, "u_judge9", open)!;
    expect(view.role).toBe("judge");
    expect(view.submissions[0]).toMatchObject({ entrant: U_ANN, wallet: null, members: [U_BEN] });
  });

  it("invitations from a team that was not accepted do not count toward proofs", () => {
    const e = fresh();
    let entries = enter(e, {}, ALICE, { members: [BOB] });
    entries = { ...entries, [ALICE]: linkWallet(entries[ALICE], ALICE) };
    entries = {
      ...entries,
      [BOB]: linkWallet(
        register(e, null, BOB, { team: "", invite: [] }, open, entryStats(entries)),
        BOB,
      ),
    };
    expect(teamWallets(entries, entries[ALICE])).toEqual([ALICE]);
  });
});

describe("external events", () => {
  const external = {
    organiser: "Devpost",
    officialUrl: "https://qie.devpost.com",
    registrationUrl: "https://qie.devpost.com/register",
    winnersApi: "https://qie.devpost.com/api/winners",
  };

  it("are listed with their links, and registration and submission here are off", () => {
    const e = fresh({ external });
    expect(e.external).toEqual(external);
    expect(() => register(e, null, ALICE, { team: "", invite: [] }, open, entryStats({}))).toThrow(
      "runs on Devpost",
    );
    expect(() => submit(e, null, ALICE, entry(), open, ids, noCtx())).toThrow(
      "https://qie.devpost.com/register",
    );
    const captain = { ...enter(fresh(), {}, ALICE, { members: [BOB] })[ALICE] };
    expect(() => acceptInvite(e, null, captain, BOB, open, entryStats({}))).toThrow("runs on");
    expect(viewFor(e, {}, null, open)!.external?.officialUrl).toBe(external.officialUrl);
  });

  it("need http(s) links, and an event with registrations here cannot move elsewhere", () => {
    expect(() => input({ external: { ...external, officialUrl: "javascript:x" } })).toThrow();
    expect(() =>
      input({ external: { organiser: "", officialUrl: external.officialUrl } }),
    ).toThrow();
    const e = fresh();
    const entries = enter(e, {}, ALICE);
    expect(() => editEvent(e, input({ external }), ORG, open, entryStats(entries))).toThrow(
      "cannot move elsewhere",
    );
    expect(editEvent(e, input({ external }), ORG, open, entryStats({})).external).toEqual(external);
  });
});

describe("the forms take people by email", () => {
  const emailOf = async (w: string) => {
    const { userStore } = await import("@/lib/users/store.server");
    return (await (await userStore())!.byId(await idOf(w)))!.email;
  };
  const now = Date.now();
  const form = (over: Record<string, unknown> = {}) => ({
    kind: "hackathon",
    title: "Typed Emails Hackathon",
    host: "QIE",
    startsAt: now - DAY,
    deadline: now + DAY,
    published: true,
    ...over,
  });

  it("checks people as emails, account ids or wallets, and everything else as the server does", () => {
    const people = ["judge@example.com", "u_abcd1234", JUDGE];
    // The server's own schema wants resolved ids: that was the bug.
    expect(eventInputSchema.safeParse(form({ judges: ["judge@example.com"] })).success).toBe(false);
    const ok = checkEventForm(form({ judges: people, organisers: ["org@example.com"] }));
    expect(ok).toMatchObject({
      ok: true,
      data: { judges: people, organisers: ["org@example.com"] },
    });
    expect(checkEventForm(form({ judges: ["not an email"] }))).toEqual({
      ok: false,
      error: "judges.0: Enter an email, account id or wallet",
    });
    expect(checkEventForm(form({ judges: people, title: "x" }))).toMatchObject({
      ok: false,
      error: expect.stringContaining("title"),
    });
    const sub = {
      title: "QIE Lend",
      description: "Lending on QIE with QUSDC collateral and a liquidation bot.",
      chainId: 1983,
      contract: CONTRACT,
      members: ["mate@example.com", BOB],
    };
    expect(submissionInputSchema.safeParse(sub).success).toBe(false);
    expect(checkSubmissionForm(sub)).toMatchObject({
      ok: true,
      data: { members: ["mate@example.com", BOB] },
    });
    expect(
      checkSubmissionForm({ ...sub, members: Array.from({ length: 11 }, (_, i) => `m${i}@x.co`) }),
    ).toMatchObject({ ok: false, error: expect.stringContaining("members") });
  });

  it("creates an event with judges and organisers by email, through the API", async () => {
    const checked = checkEventForm(
      form({ judges: [await emailOf(JUDGE)], organisers: [(await emailOf(CAROL)).toUpperCase()] }),
    );
    if (!checked.ok) throw new Error(checked.error);
    const r = await post(ORG, { action: "create", event: checked.data });
    expect(r.status).toBe(200);
    expect(r.body.event.judges).toEqual([await idOf(JUDGE)]);
    expect(r.body.event.organisers).toContain(await idOf(CAROL));
  });

  it("submits with teammates by email, through the API", async () => {
    const created = await post(ORG, { action: "create", event: form({ title: "Typed Mates" }) });
    const id = created.body.event.id as string;
    expect((await post(ALICE, { action: "register", id })).status).toBe(200);
    const checked = checkSubmissionForm({
      title: "QIE Lend",
      description: "Lending on QIE with QUSDC collateral and a liquidation bot.",
      chainId: 1983,
      contract: ALICE,
      members: [await emailOf(BOB)],
    });
    if (!checked.ok) throw new Error(checked.error);
    const r = await post(ALICE, { action: "submit", id, submission: checked.data });
    expect(r.status).toBe(200);
    expect(r.body.event.myTeam.invited).toEqual([await idOf(BOB)]);
  });
});

describe("teammates taken off a team are not stuck", () => {
  const now = Date.now();
  const DAN = "0x7777777777777777777777777777777777777777";
  const EVE = "0x8888888888888888888888888888888888888888";
  const event = async (title: string) =>
    (
      await post(ORG, {
        action: "create",
        event: {
          kind: "hackathon",
          title,
          host: "QIE",
          startsAt: now - DAY,
          deadline: now + DAY,
          published: true,
        },
      })
    ).body.event.id as string;
  const register = (who: string, id: string, invite?: string[]) =>
    post(who, { action: "register", id, registration: invite ? { team: "T", invite } : {} });

  it("a removed teammate can join another captain's team, and lead their own", async () => {
    const id = await event("Removed Mates");
    expect((await register(DAN, id, [await idOf(EVE)])).status).toBe(200);
    expect((await post(EVE, { action: "join-team", id, captain: await idOf(DAN) })).status).toBe(
      200,
    );
    // Dan takes Eve off; her entry no longer points at his team.
    const off = await register(DAN, id, []);
    expect(off.body.event.myTeam.accepted).toEqual([]);
    const entries = await readEntries((await hackathonStore())!, id);
    expect(entries[await idOf(EVE)].memberOf).toBeNull();
    const eveView = (await get(EVE, `?id=${id}`)).body.event;
    expect(eveView.memberOf).toBeNull();
    expect(eveView.participants.map((x: Answer) => x.id)).toContain(await idOf(EVE));

    // Another captain invites her: she can accept.
    expect((await register(ALICE, id, [await idOf(EVE)])).status).toBe(200);
    const joined = await post(EVE, { action: "join-team", id, captain: await idOf(ALICE) });
    expect(joined.status).toBe(200);
    expect(joined.body.event.memberOf).toBe(await idOf(ALICE));
    expect((await post(EVE, { action: "leave-team", id })).status).toBe(200);

    // Or she leads her own team.
    const own = await register(EVE, id, [await idOf(CAROL)]);
    expect(own.status).toBe(200);
    expect(own.body.event.myTeam.invited).toEqual([await idOf(CAROL)]);
  });

  it("an entry left pointing at a team that dropped them is ignored", async () => {
    const id = await event("Stale Mates");
    expect((await register(EVE, id)).status).toBe(200);
    // A pointer the captain does not back (a half-written join, or older data).
    const store = (await hackathonStore())!;
    const dan = await idOf(DAN);
    await updateEntry(store, id, await idOf(EVE), 500, (cur) => ({ ...cur!, memberOf: dan }));
    expect((await register(EVE, id, [await idOf(CAROL)])).status).toBe(200);
    const entries = await readEntries(store, id);
    expect(entries[await idOf(EVE)].memberOf).toBeNull();
  });

  it("declining one invitation keeps your place on the team you are on", async () => {
    const id = await event("Two Invites");
    expect((await register(DAN, id, [await idOf(EVE)])).status).toBe(200);
    expect((await register(ALICE, id, [await idOf(EVE)])).status).toBe(200);
    expect((await post(EVE, { action: "join-team", id, captain: await idOf(DAN) })).status).toBe(
      200,
    );
    const declined = await post(EVE, { action: "leave-team", id, captain: await idOf(ALICE) });
    expect(declined.status).toBe(200);
    expect(declined.body.event.memberOf).toBe(await idOf(DAN));
    expect(declined.body.event.invites).toEqual([]);
  });
});
