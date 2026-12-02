import { describe, expect, it } from "bun:test";
import { TtlCache } from "./ttl-cache";

describe("TtlCache", () => {
  it("expires entries after their time", () => {
    let now = 0;
    const cache = new TtlCache<number>(1000, 10, () => now);
    cache.set("a", 1);
    expect(cache.get("a")).toBe(1);
    now = 999;
    expect(cache.get("a")).toBe(1);
    now = 1000;
    expect(cache.get("a")).toBeUndefined();
  });

  it("drops the oldest entry past its size cap", () => {
    const cache = new TtlCache<number>(60_000, 2);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("c", 3);
    expect(cache.size).toBe(2);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.get("c")).toBe(3);
  });

  it("shares one load between concurrent misses", async () => {
    const cache = new TtlCache<number>(60_000);
    let calls = 0;
    const load = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      return 7;
    };
    const [a, b] = await Promise.all([cache.getOrLoad("k", load), cache.getOrLoad("k", load)]);
    expect([a, b]).toEqual([7, 7]);
    expect(calls).toBe(1);
    expect(await cache.getOrLoad("k", load)).toBe(7);
    expect(calls).toBe(1);
  });

  it("does not keep a failure or a result it was told to reject", async () => {
    const cache = new TtlCache<number | null>(60_000);
    await expect(
      cache.getOrLoad("k", async () => {
        throw new Error("down");
      }),
    ).rejects.toThrow("down");
    expect(
      await cache.getOrLoad(
        "k",
        async () => null,
        (v) => v !== null,
      ),
    ).toBeNull();
    expect(cache.get("k")).toBeUndefined();
    expect(
      await cache.getOrLoad(
        "k",
        async () => 3,
        (v) => v !== null,
      ),
    ).toBe(3);
    expect(cache.get("k")).toBe(3);
  });
});
