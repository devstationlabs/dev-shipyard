import { describe, expect, it } from "bun:test";
import { summariseMarket, type MarketLog } from "./builder-market";

const ME = "0x1111111111111111111111111111111111111111";
const YOU = "0x2222222222222222222222222222222222222222";

const log = (over: Partial<MarketLog>): MarketLog => ({
  id: 1,
  actor: YOU,
  creator: ME,
  currency: 0,
  amount: 100n,
  fee: 5n,
  txHash: "0x1",
  at: 1000,
  ...over,
});

describe("summariseMarket", () => {
  it("totals the creator's share of sales and paid deploys, and tips", () => {
    const s = summariseMarket(ME.toUpperCase().replace("0X", "0x"), {
      published: [{ id: 1, creator: ME, currency: 0, price: 100n, txHash: "0xp", at: 10 }],
      purchased: [
        log({}),
        log({ actor: ME, creator: YOU, at: 2000 }), // my purchase
        log({ actor: ME, txHash: "0xself" }), // buying my own: not a sale
        log({ currency: 1, amount: 2_000_000n, fee: 100_000n }),
      ],
      deployed: [log({ amount: 0n, fee: 0n }), log({ amount: 50n, fee: 2n })],
      tipped: [log({ amount: 7n, fee: 0n }), log({ creator: YOU, amount: 9n })],
    });
    expect(s.earned).toEqual({ QIE: (95n + 95n + 48n).toString(), QUSDC: "1900000" });
    expect(s.tips).toEqual({ QIE: "7", QUSDC: "0" });
    expect(s.sales).toBe(2);
    expect(s.paidDeploys).toBe(1);
    expect(s.tipsReceived).toBe(1);
    expect(s.eventsAvailable).toBe(true);
    expect(s.events[0]).toMatchObject({ type: "purchase", at: 2000 });
    expect(s.events.map((e) => e.type)).toContain("listing");
  });

  it("reports unavailable totals, never zero, when a list could not be read", () => {
    const s = summariseMarket(ME, {
      published: [],
      purchased: null,
      deployed: [],
      tipped: null,
    });
    expect(s.earned).toBeNull();
    expect(s.tips).toBeNull();
    expect(s.sales).toBeNull();
    expect(s.tipsReceived).toBeNull();
    expect(s.paidDeploys).toBe(0);
    expect(s.eventsAvailable).toBe(false);
  });

  it("caps the timeline", () => {
    const many = Array.from({ length: 10 }, (_, i) => log({ at: i, txHash: `0x${i}` }));
    const s = summariseMarket(ME, { published: [], purchased: many, deployed: [], tipped: [] }, 3);
    expect(s.events.map((e) => e.at)).toEqual([9, 8, 7]);
    expect(s.sales).toBe(10);
  });
});
