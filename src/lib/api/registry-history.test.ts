import { describe, expect, it } from "bun:test";
import { encodeFunctionData } from "viem";
import { projectRegistryAbi } from "../abis/projectRegistry";
import {
  decodeRegistration,
  dedupeDeployments,
  deploymentsFromTxs,
  fetchTxPages,
  registrationCounts,
  registrations,
  RECORD_DEPLOYMENT_SELECTOR,
  type ExplorerTx,
} from "./registry-history";

const REGISTRY = "0x75d7b39bc827367c409e1a2bf805bd5f337ca27b";
const ALICE = "0x1111111111111111111111111111111111111111";
const BOB = "0x2222222222222222222222222222222222222222";
const C1 = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const C2 = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

const calldata = (contract: string, name = "Counter", tx = "0xdeploy") =>
  encodeFunctionData({
    abi: projectRegistryAbi,
    functionName: "recordDeployment",
    args: [contract as `0x${string}`, "custom", name, "QIE Testnet", tx],
  });

const tx = (from: string, input: string, at: number, extra: Partial<ExplorerTx> = {}) =>
  ({
    hash: `0x${at.toString(16).padStart(64, "0")}`,
    from,
    to: REGISTRY,
    input,
    isError: "0",
    timeStamp: String(at),
    ...extra,
  }) satisfies ExplorerTx;

describe("decodeRegistration", () => {
  it("reads every argument back out of the calldata", () => {
    const input = calldata(C1, "My Token", "0xabc");
    expect(input.startsWith(RECORD_DEPLOYMENT_SELECTOR)).toBe(true);
    expect(decodeRegistration(input)).toEqual({
      contractAddress: "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa",
      templateId: "custom",
      projectName: "My Token",
      network: "QIE Testnet",
      txHash: "0xabc",
    });
  });
  it("ignores anything that is not recordDeployment", () => {
    expect(decodeRegistration("0xa9059cbb0000")).toBeNull();
    expect(decodeRegistration(RECORD_DEPLOYMENT_SELECTOR + "00")).toBeNull();
    expect(decodeRegistration(undefined)).toBeNull();
  });
});

describe("deploymentsFromTxs", () => {
  it("rebuilds one wallet's list, oldest first, without repeats or failures", () => {
    const txs = [
      tx(ALICE, calldata(C2, "Second"), 300),
      tx(ALICE, calldata(C1, "First"), 100),
      tx(ALICE, calldata(C1, "First again"), 400),
      tx(ALICE, calldata(C2, "Reverted"), 50, { isError: "1" }),
      tx(BOB, calldata(C1, "Bob's"), 200),
      tx(ALICE, calldata(C1), 500, { to: "0x0000000000000000000000000000000000000001" }),
      tx(ALICE, "0xa9059cbb", 600),
    ];
    const rows = deploymentsFromTxs(txs, REGISTRY, ALICE.toUpperCase().replace("0X", "0x"));
    expect(rows.map((r) => [r.projectName, r.deployedAt])).toEqual([
      ["First", 100n],
      ["Second", 300n],
    ]);
  });
});

describe("registrations", () => {
  it("decodes only successful recordDeployment calls to the registry", () => {
    const rows = registrations(
      [
        tx(ALICE, calldata(C1, "A"), 1),
        tx(BOB, calldata(C2, "B"), 2, { isError: "1" }),
        tx(BOB, "0xa9059cbb", 3),
        tx(BOB, calldata(C2, "C"), 4, { to: ALICE }),
      ],
      REGISTRY,
    );
    expect(rows.map((r) => [r.tx.from, r.args.projectName])).toEqual([[ALICE, "A"]]);
  });
});

describe("dedupeDeployments", () => {
  it("keeps the first registration of each contract", () => {
    const rows = [
      { contractAddress: C1, n: 1 },
      { contractAddress: C1.toUpperCase().replace("0X", "0x"), n: 2 },
      { contractAddress: C2, n: 3 },
    ];
    expect(dedupeDeployments(rows).map((r) => r.n)).toEqual([1, 3]);
  });
});

describe("registrationCounts", () => {
  it("counts distinct contracts, so registering one twice does not raise a rank", () => {
    const txs = [
      tx(ALICE, calldata(C1), 100),
      tx(ALICE, calldata(C1), 200),
      tx(ALICE, calldata(C2), 300),
      tx(BOB, calldata(C1), 400),
      tx(BOB, calldata(C2), 500, { txreceipt_status: "0" }),
    ];
    expect(registrationCounts(txs, REGISTRY)).toEqual({ [ALICE]: 2, [BOB]: 1 });
  });
  it("applies a time window in milliseconds", () => {
    const txs = [tx(ALICE, calldata(C1), 100), tx(ALICE, calldata(C2), 300)];
    expect(registrationCounts(txs, REGISTRY, { since: 200_000, until: 400_000 })).toEqual({
      [ALICE]: 1,
    });
  });
});

describe("fetchTxPages", () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => tx(ALICE, "0x", i));

  it("pages until a short page", async () => {
    const asked: string[] = [];
    const out = await fetchTxPages({
      url: (page, offset) => `p=${page}&o=${offset}`,
      fetchJson: async (url) => {
        asked.push(url);
        return { result: url.startsWith("p=1") ? rows(2) : rows(1) };
      },
      pageSize: 2,
    });
    expect(asked).toEqual(["p=1&o=2", "p=2&o=2"]);
    expect(out).toEqual({ txs: [...rows(2), ...rows(1)], partial: false });
  });

  it("stops at the page cap and says the answer is partial", async () => {
    const out = await fetchTxPages({
      url: (page) => String(page),
      fetchJson: async () => ({ result: rows(2) }),
      pageSize: 2,
      maxPages: 3,
    });
    expect(out?.txs.length).toBe(6);
    expect(out?.partial).toBe(true);
  });

  it("treats 'no transactions found' as an empty, complete answer", async () => {
    const out = await fetchTxPages({
      url: () => "x",
      fetchJson: async () => ({ status: "0", message: "No transactions found", result: [] }),
    });
    expect(out).toEqual({ txs: [], partial: false });
    const odd = await fetchTxPages({
      url: () => "x",
      fetchJson: async () => ({ status: "0", message: "No transactions found", result: null }),
    });
    expect(odd).toEqual({ txs: [], partial: false });
  });

  it("returns null when the first page fails, partial when a later one does", async () => {
    expect(
      await fetchTxPages({
        url: () => "x",
        fetchJson: async () => {
          throw new Error("down");
        },
      }),
    ).toBeNull();
    expect(
      await fetchTxPages({ url: () => "x", fetchJson: async () => ({ result: "error" }) }),
    ).toBeNull();
    let n = 0;
    const out = await fetchTxPages({
      url: () => "x",
      fetchJson: async () => {
        if (n++ === 0) return { result: rows(2) };
        throw new Error("down");
      },
      pageSize: 2,
    });
    expect(out).toEqual({ txs: rows(2), partial: true });
  });

  it("stops at the deadline", async () => {
    let now = 0;
    const out = await fetchTxPages({
      url: () => "x",
      fetchJson: async () => {
        now += 10_000;
        return { result: rows(2) };
      },
      pageSize: 2,
      deadlineMs: 15_000,
      now: () => now,
    });
    expect(out?.txs.length).toBe(4);
    expect(out?.partial).toBe(true);
  });
});
