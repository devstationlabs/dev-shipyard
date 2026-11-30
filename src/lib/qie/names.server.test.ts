import { afterEach, describe, expect, test } from "bun:test";
import type { IdentitySources } from "./client";
import { clearNameCache, primaryName, primaryNames, setNameSources } from "./names.server";

// The server's .qie name cache: one lookup per wallet however many visitors
// ask at once, a found name kept, "no name" retried sooner.

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const NONE = "0x3333333333333333333333333333333333333333";

// A registration whose calldata carries one label, free or chosen.
function order(free: boolean, label: string): string {
  const word = (hex: string) => hex.padStart(64, "0");
  const text = Buffer.from(label).toString("hex").padEnd(64, "0");
  return `0xbc96db3f${word("40")}${word(free ? "1" : "0")}${text}`;
}

let calls = 0;
function fake(names: Record<string, { label: string; free?: boolean }>) {
  setNameSources((address) => {
    const entry = names[address.toLowerCase()];
    const sources: IdentitySources = {
      nameCount: async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 20));
        return entry ? 1 : 0;
      },
      tokenIds: async () => (entry ? ["7"] : []),
      mintTx: async () => "0xtx",
      mintedIn: async () => ["7"],
      txInput: async () => (entry ? order(!!entry.free, entry.label) : null),
      firstSeenAt: async () => null,
    };
    return sources;
  });
}

afterEach(() => {
  clearNameCache();
  setNameSources(null);
  calls = 0;
});

describe("server .qie names", () => {
  test("a lookup that hit an error is not cached, and is left out of a batch", async () => {
    let fail = true;
    setNameSources(() => ({
      nameCount: async () => {
        calls++;
        if (fail) throw new Error("explorer 429");
        return 1;
      },
      tokenIds: async () => ["7"],
      mintTx: async () => "0xtx",
      mintedIn: async () => ["7"],
      txInput: async () => order(false, "alice"),
      firstSeenAt: async () => null,
    }));
    // Unknown, not "no name": the browser will ask again.
    expect(await primaryNames([A])).toEqual({});
    fail = false;
    expect((await primaryName(A))?.full).toBe("alice.qie");
    expect(calls).toBe(2);
  });

  test("many requests for one wallet at once share one lookup", async () => {
    fake({ [A]: { label: "alice" } });
    const all = await Promise.all(Array.from({ length: 10 }, () => primaryName(A)));
    expect(all.every((n) => n?.full === "alice.qie")).toBe(true);
    expect(calls).toBe(1);
  });

  test("a found name is answered from the cache afterwards", async () => {
    fake({ [A]: { label: "alice" } });
    await primaryName(A);
    await primaryName(A.toUpperCase().replace("0X", "0x"));
    expect(calls).toBe(1);
  });

  test("a batch answers every wallet, free names marked, missing ones null", async () => {
    fake({ [A]: { label: "alice" }, [B]: { label: "ykhli97464", free: true } });
    const out = await primaryNames([A, B, NONE, "not-an-address"]);
    expect(out[A]?.full).toBe("alice.qie");
    expect(out[B]).toMatchObject({ full: "ykhli97464.qie", free: true });
    expect(out[NONE]).toBeNull();
    expect(Object.keys(out)).toHaveLength(3);
  });
});
