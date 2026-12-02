import { describe, expect, it } from "bun:test";
import { parseEther } from "viem";
import { decideHistorySlot, decideReserve, liveEntries, settle, spentWei } from "./ledger.server";
import {
  getSponsorActivityLast24h,
  MAX_PAGES,
  PAGE_SIZE,
  WindowNotCovered,
} from "./explorer-spend";
import { boundedDeployGas, CONSTRUCTOR_ALLOWANCE_GAS, MAX_INITCODE_BYTES } from "./pricing";

const QIE = (n: string) => parseEther(n);
const DAY = 24 * 60 * 60 * 1000;

describe("send ledger", () => {
  const base = { budgetWei: QIE("9"), now: 1_000_000_000_000 };

  it("reserves within the budget, then refuses the send that would pass it", () => {
    let doc = null;
    for (let i = 0; i < 9; i++) {
      const r = decideReserve(doc, { ...base, to: `0x${i}`, wei: QIE("1"), id: `r${i}` });
      expect(r.refused).toBeNull();
      doc = r.doc;
    }
    expect(decideReserve(doc, { ...base, to: "0xa", wei: QIE("1"), id: "x" }).refused).toBe(
      "budget",
    );
  });

  it("pays a wallet once per 24 hours, whatever its case", () => {
    const first = decideReserve(null, { ...base, to: "0xAbC", wei: 1n, id: "a" });
    expect(first.refused).toBeNull();
    expect(decideReserve(first.doc, { ...base, to: "0xabc", wei: 1n, id: "b" }).refused).toBe(
      "recipient",
    );
    // A day later the entry has aged out.
    const later = decideReserve(first.doc, {
      ...base,
      now: base.now + DAY,
      to: "0xabc",
      wei: 1n,
      id: "c",
    });
    expect(later.refused).toBeNull();
    expect(later.doc?.entries).toHaveLength(1);
  });

  it("is never looser than the explorer: its spend and recipients count too", () => {
    expect(
      decideReserve(null, { ...base, floorSpentWei: QIE("8.5"), to: "0x1", wei: QIE("1"), id: "a" })
        .refused,
    ).toBe("budget");
    expect(
      decideReserve(null, {
        ...base,
        otherRecipients: new Set(["0x1"]),
        to: "0x1",
        wei: 1n,
        id: "a",
      }).refused,
    ).toBe("recipient");
  });

  it("a released reservation is given back; a sent one keeps counting", () => {
    const a = decideReserve(null, { ...base, to: "0x1", wei: QIE("4"), id: "a" }).doc;
    const b = decideReserve(a, { ...base, to: "0x2", wei: QIE("4"), id: "b" }).doc;
    const released = settle(b, "a", "released", base.now);
    expect(spentWei(liveEntries(released, base.now))).toBe(QIE("4"));
    const confirmed = settle(b, "b", { hash: "0xh" }, base.now);
    expect(confirmed.entries.find((e) => e.id === "b")).toMatchObject({
      state: "sent",
      hash: "0xh",
    });
  });

  it("a send waiting for its receipt stays reserved, with its hash, and keeps counting", () => {
    const a = decideReserve(null, { ...base, to: "0x1", wei: QIE("4"), id: "a" }).doc;
    const pending = settle(a, "a", { hash: "0xh", pending: true }, base.now);
    expect(pending.entries[0]).toMatchObject({ state: "reserved", hash: "0xh" });
    expect(spentWei(liveEntries(pending, base.now))).toBe(QIE("4"));
    expect(decideReserve(pending, { ...base, to: "0x1", wei: QIE("1"), id: "c" }).refused).toBe(
      "recipient",
    );
  });

  it("refuses a zero or negative send", () => {
    expect(decideReserve(null, { ...base, to: "0x1", wei: 0n, id: "a" }).refused).toBe("budget");
  });
});

describe("account allowance", () => {
  it("allows max uses in the window, then refuses until the oldest ages out", () => {
    const limit = { max: 2, windowMs: 1000 };
    const a = decideHistorySlot(null, limit, 0);
    const b = decideHistorySlot(a.doc, limit, 10);
    expect(decideHistorySlot(b.doc, limit, 20).refused).toBe(true);
    expect(decideHistorySlot(b.doc, limit, 1001).refused).toBe(false);
  });
});

describe("explorer reading", () => {
  const ME = "0x000000000000000000000000000000000000beef";
  const now = 2_000_000_000_000;
  const sec = (ms: number) => String(Math.floor(ms / 1000));
  function explorer(pages: Array<Array<Record<string, string>>>) {
    const asked: string[] = [];
    const fetcher = (async (url: string) => {
      asked.push(url);
      const page = Number(new URL(url).searchParams.get("page"));
      return Response.json({ status: "1", message: "OK", result: pages[page - 1] ?? [] });
    }) as unknown as typeof fetch;
    return { fetcher, asked };
  }
  const out = (at: number, to = "0x1", value = "10") => ({
    from: ME,
    to,
    value,
    gasUsed: "1",
    gasPrice: "1",
    timeStamp: sec(at),
  });
  const dust = (at: number) => ({
    from: "0xattacker",
    to: ME,
    value: "1",
    gasUsed: "1",
    gasPrice: "1",
    timeStamp: sec(at),
  });

  it("counts only the wallet's own sends, and asks the explorer for those", async () => {
    const { fetcher, asked } = explorer([[out(now - 1000), dust(now - 2000), out(now - 2 * DAY)]]);
    const r = await getSponsorActivityLast24h(1983, ME, fetcher, now);
    expect(r.spentWei).toBe(11n);
    expect([...r.recipients]).toEqual(["0x1"]);
    expect(asked[0]).toContain("filter_by=from");
  });

  it("reads past a page of dust to the wallet's own sends", async () => {
    const page1 = Array.from({ length: PAGE_SIZE }, (_, i) => dust(now - 1000 - i));
    const page2 = [out(now - 5000, "0x2", "500"), out(now - 2 * DAY)];
    const { fetcher } = explorer([page1, page2]);
    const r = await getSponsorActivityLast24h(1983, ME, fetcher, now);
    expect(r.spentWei).toBe(501n);
  });

  it("fails closed when a flood stops it covering the 24 hours", async () => {
    const full = Array.from({ length: PAGE_SIZE }, (_, i) => dust(now - 1000 - i));
    const { fetcher } = explorer(Array.from({ length: MAX_PAGES + 1 }, () => full));
    await expect(getSponsorActivityLast24h(1983, ME, fetcher, now)).rejects.toBeInstanceOf(
      WindowNotCovered,
    );
  });

  it("an error answer is not an empty history", async () => {
    const fetcher = (async () =>
      Response.json({
        status: "0",
        message: "NOTOK",
        result: "rate limited",
      })) as unknown as typeof fetch;
    await expect(getSponsorActivityLast24h(1983, ME, fetcher, now)).rejects.toThrow();
    const empty = (async () =>
      Response.json({
        status: "0",
        message: "No transactions found",
        result: [],
      })) as unknown as typeof fetch;
    expect((await getSponsorActivityLast24h(1983, ME, empty, now)).spentWei).toBe(0n);
  });
});

describe("sponsored gas bound", () => {
  it("grows with the code's size and caps the deposit at the runtime ceiling", () => {
    expect(boundedDeployGas(0)).toBe(53_000n + CONSTRUCTOR_ALLOWANCE_GAS);
    expect(boundedDeployGas(1000)).toBeGreaterThan(boundedDeployGas(100));
    // Far below a block-burning constructor's 6M+.
    expect(boundedDeployGas(MAX_INITCODE_BYTES)).toBeLessThan(7_000_000n);
  });
});
