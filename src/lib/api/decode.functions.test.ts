import { describe, expect, it } from "bun:test";
import type { Hex } from "viem";
import { attachLogs, logToEvent, traceUnavailableReason } from "./decode.functions";
import type { RouteCall } from "@/lib/data/transactions";

// Routebook must not present a partial decode as a complete one: a missing
// trace has to be flagged, and events must be shown where they were emitted
// rather than every node claiming it emitted none.

const TOKEN = "0x1111111111111111111111111111111111111111";
const ROUTER = "0x2222222222222222222222222222222222222222";
const ALICE = "0x000000000000000000000000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Hex;
const BOB = "0x000000000000000000000000bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as Hex;
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" as Hex;
const APPROVAL = "0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925" as Hex;

function node(id: string, addr: string, children: RouteCall[] = [], failed = false): RouteCall {
  return {
    id,
    type: failed ? "failed" : id === "r" ? "user" : "internal",
    contractAddress: addr,
    fn: "f()",
    args: [],
    events: [],
    gasUsed: 0,
    children,
  };
}

const sym = () => "TKN";
const dec = () => 18;

describe("logToEvent", () => {
  it("decodes a Transfer with scaled amount", () => {
    const ev = logToEvent(
      { address: TOKEN, topics: [TRANSFER, ALICE, BOB], data: `0x${(10n ** 18n).toString(16)}` },
      sym,
      dec,
    );
    expect(ev.name).toBe("Transfer");
    expect(ev.isApproval).toBe(false);
    expect(ev.args[2].value).toBe("1 TKN");
  });

  it("flags an unlimited Approval", () => {
    const ev = logToEvent(
      { address: TOKEN, topics: [APPROVAL, ALICE, BOB], data: `0x${"f".repeat(64)}` },
      sym,
      dec,
    );
    expect(ev.name).toBe("Approval");
    expect(ev.isApproval).toBe(true);
    expect(ev.args[2].value).toBe("Unlimited");
  });

  it("keeps unknown events visible by topic0 and raw args", () => {
    const ev = logToEvent(
      { address: TOKEN, topics: [`0x${"ab".repeat(32)}` as Hex, ALICE], data: "0x1234" },
      sym,
      dec,
    );
    expect(ev.name.startsWith("event 0xabababab")).toBe(true);
    expect(ev.args.map((a) => a.name)).toEqual(["topic1", "data"]);
  });
});

describe("attachLogs", () => {
  const ev = (name: string) => ({ name, args: [] });

  it("puts a log on the deepest live node whose target emitted it", () => {
    const tokenCall = node("r.1.1", TOKEN);
    const route = node("r", ROUTER, [node("r.1", ROUTER, [tokenCall])]);
    attachLogs(route, [{ address: TOKEN, event: ev("Transfer") }]);
    expect(tokenCall.events.map((e) => e.name)).toEqual(["Transfer"]);
    expect(route.events).toEqual([]);
  });

  it("skips reverted frames, whose logs never reach the receipt", () => {
    const reverted = node("r.2.1", TOKEN, [], true);
    const live = node("r.1", TOKEN);
    const route = node("r", ROUTER, [live, node("r.2", ROUTER, [reverted])]);
    attachLogs(route, [{ address: TOKEN, event: ev("Transfer") }]);
    expect(live.events).toHaveLength(1);
    expect(reverted.events).toHaveLength(0);
  });

  it("falls back to the root rather than dropping an unmatched log", () => {
    const route = node("r", ROUTER);
    attachLogs(route, [{ address: TOKEN, event: ev("Transfer") }]);
    expect(route.events).toHaveLength(1);
  });
});

describe("traceUnavailableReason", () => {
  it("names the missing debug namespace when the RPC lacks it", () => {
    expect(traceUnavailableReason({ code: -32601, message: "x" })).toMatch(
      /does not support debug_traceTransaction/,
    );
    expect(
      traceUnavailableReason(new Error("the method debug_traceTransaction does not exist")),
    ).toMatch(/does not support/);
  });

  it("still says internal calls are unavailable for any other failure", () => {
    expect(traceUnavailableReason(new Error("timeout"))).toMatch(/internal calls are unavailable/);
  });
});
