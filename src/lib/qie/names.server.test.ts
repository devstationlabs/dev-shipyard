import { afterEach, describe, expect, test } from "bun:test";
import type { OfficialSources } from "./official";
import { clearNameCache, primaryName, primaryNames, setOfficialSources } from "./names.server";

// The server's .qie name cache over QIE's official contracts: one lookup per
// wallet however many visitors ask at once, answers kept, failures not.

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const NONE = "0x3333333333333333333333333333333333333333";

let calls = 0;
/** Wallet -> { default name, free name }, names resolving back to their wallet. */
function fake(book: Record<string, { chosen?: string; free?: string }>, fail = () => false) {
  const records = new Map<string, { address: string; paid: boolean }>();
  for (const [wallet, n] of Object.entries(book)) {
    if (n.chosen) records.set(n.chosen, { address: wallet, paid: true });
    if (n.free) records.set(n.free, { address: wallet, paid: false });
  }
  setOfficialSources(
    (): OfficialSources => ({
      defaultName: async (owner) => {
        calls++;
        await new Promise((r) => setTimeout(r, 20));
        if (fail()) throw new Error("rpc timeout");
        return book[owner.toLowerCase()]?.chosen ?? "";
      },
      freeName: async (owner) => book[owner.toLowerCase()]?.free ?? "",
      forward: async (name) => records.get(name) ?? null,
    }),
  );
}

afterEach(() => {
  clearNameCache();
  setOfficialSources(null);
  calls = 0;
});

describe("server .qie names", () => {
  test("a lookup that hit an error is not cached, and is left out of a batch", async () => {
    let down = true;
    fake({ [A]: { chosen: "alice.qie" } }, () => down);
    // Unknown, not "no name": the browser will ask again.
    expect(await primaryNames([A])).toEqual({});
    down = false;
    expect((await primaryName(A))?.full).toBe("alice.qie");
    expect(calls).toBe(2);
  });

  test("many requests for one wallet at once share one lookup", async () => {
    fake({ [A]: { chosen: "alice.qie" } });
    const all = await Promise.all(Array.from({ length: 10 }, () => primaryName(A)));
    expect(all.every((n) => n?.full === "alice.qie")).toBe(true);
    expect(calls).toBe(1);
  });

  test("an answer is served from the cache afterwards, whatever the address casing", async () => {
    fake({ [A]: { chosen: "alice.qie" }, [NONE]: {} });
    await primaryName(A);
    await primaryName(A.toUpperCase().replace("0X", "0x"));
    await primaryName(NONE);
    await primaryName(NONE);
    expect(calls).toBe(2);
  });

  test("a batch answers every wallet, free names marked, missing ones null", async () => {
    fake({ [A]: { chosen: "alice.qie" }, [B]: { free: "ykhli97464.qie" } });
    const out = await primaryNames([A, B, NONE, "not-an-address"]);
    expect(out[A]?.full).toBe("alice.qie");
    expect(out[A]?.free).toBeUndefined();
    expect(out[B]).toMatchObject({ full: "ykhli97464.qie", free: true });
    expect(out[NONE]).toBeNull();
    expect(Object.keys(out)).toHaveLength(3);
  });
});
