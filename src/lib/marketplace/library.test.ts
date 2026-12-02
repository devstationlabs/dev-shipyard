import { describe, expect, it } from "bun:test";
import { isListed, readPurchased } from "./library";

describe("library", () => {
  it("reads every purchase once, newest first, including delisted ones", async () => {
    const listings: Record<number, { id: number; active: boolean; hidden: boolean }> = {
      1: { id: 1, active: true, hidden: false },
      2: { id: 2, active: false, hidden: false },
      3: { id: 3, active: true, hidden: true },
    };
    const reads: number[] = [];
    const got = await readPurchased([1, 2, 3, 1], async (id) => {
      reads.push(id);
      return listings[id] ?? null;
    });
    expect(reads.sort()).toEqual([1, 2, 3]);
    expect(got.map((l) => l.id)).toEqual([3, 2, 1]);
    expect(got.map(isListed)).toEqual([false, false, true]);
  });

  it("reads in batches and fails loudly rather than dropping a purchase", async () => {
    let inFlight = 0;
    let most = 0;
    await readPurchased(
      Array.from({ length: 20 }, (_, i) => i),
      async (id) => {
        inFlight++;
        most = Math.max(most, inFlight);
        await new Promise((r) => setTimeout(r, 1));
        inFlight--;
        return id;
      },
      8,
    );
    expect(most).toBe(8);
    await expect(
      readPurchased([1, 2], async (id) => {
        if (id === 2) throw new Error("RPC down");
        return id;
      }),
    ).rejects.toThrow("RPC down");
  });

  it("leaves out a listing that no longer exists", async () => {
    expect(await readPurchased([1, 9], async (id) => (id === 9 ? null : id))).toEqual([1]);
  });
});
