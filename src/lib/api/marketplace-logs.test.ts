import { describe, expect, it } from "bun:test";
import { encodeAbiParameters, keccak256, pad, toBytes, toHex } from "viem";
import { fetchLogPages, parseMarketLogs, parsePublishedLogs } from "./marketplace-logs.server";

const BUYER = "0x1111111111111111111111111111111111111111";
const CREATOR = "0x2222222222222222222222222222222222222222";
const topic = (sig: string) => keccak256(toBytes(sig));

describe("parseMarketLogs", () => {
  it("reads id, actor, creator, amount and fee from a purchase", () => {
    const data = encodeAbiParameters(
      [{ type: "uint8" }, { type: "uint256" }, { type: "uint256" }],
      [1, 5_000_000n, 250_000n],
    );
    const [e] = parseMarketLogs("Purchased", [
      {
        topics: [
          topic("Purchased(uint256,address,address,uint8,uint256,uint256)"),
          pad(toHex(7)),
          pad(BUYER),
          pad(CREATOR),
        ],
        data,
        transactionHash: "0xabc",
        timeStamp: "0x10",
      },
    ]);
    expect(e).toEqual({
      id: 7,
      actor: BUYER,
      creator: CREATOR,
      currency: 1,
      amount: 5_000_000n,
      fee: 250_000n,
      txHash: "0xabc",
      at: 16_000,
    });
  });

  it("gives a tip no fee and skips malformed logs", () => {
    const data = encodeAbiParameters([{ type: "uint8" }, { type: "uint256" }], [0, 9n]);
    const events = parseMarketLogs("Tipped", [
      { topics: ["0x", pad(toHex(1)), pad(BUYER), pad(CREATOR)], data },
      { topics: ["0x"], data },
    ]);
    expect(events).toHaveLength(1);
    expect(events[0].fee).toBe(0n);
    expect(events[0].amount).toBe(9n);
  });
});

describe("parsePublishedLogs", () => {
  it("reads the currency and price", () => {
    const data = encodeAbiParameters(
      [
        { type: "uint8" },
        { type: "uint8" },
        { type: "uint8" },
        { type: "uint256" },
        { type: "string" },
        { type: "bytes32" },
      ],
      [2, 1, 0, 42n, "Vault", pad("0x01")],
    );
    const [e] = parsePublishedLogs([
      { topics: ["0x", pad(toHex(3)), pad(CREATOR)], data, transactionHash: "0xdef" },
    ]);
    expect(e).toMatchObject({ id: 3, creator: CREATOR, currency: 1, price: 42n, txHash: "0xdef" });
  });
});

describe("fetchLogPages", () => {
  const rows = (n: number) => Array.from({ length: n }, () => ({ topics: [], data: "0x" }));

  it("follows pages until a short one", async () => {
    const seen: number[] = [];
    const logs = await fetchLogPages(
      (page) => String(page),
      async (url) => {
        seen.push(Number(url));
        return { result: url === "1" ? rows(1000) : rows(3) };
      },
    );
    expect(seen).toEqual([1, 2]);
    expect(logs).toHaveLength(1003);
  });

  it("says unavailable, not a smaller total, when history is cut short", async () => {
    expect(
      await fetchLogPages(
        () => "x",
        async () => ({ result: rows(1000) }),
      ),
    ).toBeNull();
    let n = 0;
    expect(
      await fetchLogPages(
        () => "x",
        async () => {
          if (n++ === 0) return { result: rows(1000) };
          throw new Error("down");
        },
      ),
    ).toBeNull();
  });

  it("treats 'no logs found' as an empty history", async () => {
    expect(
      await fetchLogPages(
        () => "x",
        async () => ({ message: "No logs found", result: null }),
      ),
    ).toEqual([]);
    expect(
      await fetchLogPages(
        () => "x",
        async () => ({ result: "error" }),
      ),
    ).toBeNull();
  });
});
