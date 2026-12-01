import { describe, expect, test } from "bun:test";
import { keccak256, toHex } from "viem";
import { nameTokenId, officialPrimaryName, plausibleName, type OfficialSources } from "./official";

const ME = "0x172083F7f31f82e4B57bA8aCf9822C72BB35b174";
const OTHER = "0x00000000000000000000000000000000000000bb";

function sources(o: Partial<OfficialSources>): OfficialSources {
  return {
    defaultName: async () => "",
    freeName: async () => "",
    forward: async () => null,
    ...o,
  };
}

describe("officialPrimaryName", () => {
  test("uses the default name the owner chose, verified forward", async () => {
    const n = await officialPrimaryName(
      sources({
        defaultName: async () => "alice.qie",
        freeName: async () => "grifs92041.qie",
        forward: async (name) => ({ address: ME.toLowerCase(), paid: name === "alice.qie" }),
      }),
      ME,
    );
    expect(n).toMatchObject({ full: "alice.qie", label: "alice", tld: "qie" });
    expect(n?.free).toBeUndefined();
  });

  test("falls back to the free name, marked free", async () => {
    const n = await officialPrimaryName(
      sources({
        freeName: async () => "grifs92041.qie",
        forward: async () => ({ address: ME, paid: false }),
      }),
      ME,
    );
    expect(n).toMatchObject({ full: "grifs92041.qie", free: true });
  });

  test("never shows a name that resolves to another wallet", async () => {
    // The reverse contracts are unverified: a name they return is only a
    // candidate until the record store points it back at this wallet.
    const spoof = await officialPrimaryName(
      sources({
        defaultName: async () => "uniswap-router.qie",
        freeName: async () => "grifs92041.qie",
        forward: async (name) =>
          name === "uniswap-router.qie"
            ? { address: OTHER, paid: true }
            : { address: ME, paid: false },
      }),
      ME,
    );
    expect(spoof?.full).toBe("grifs92041.qie");
    const none = await officialPrimaryName(
      sources({
        defaultName: async () => "uniswap-router.qie",
        forward: async () => ({ address: OTHER, paid: true }),
      }),
      ME,
    );
    expect(none).toBeNull();
  });

  test("a name no store resolves (expired, unknown) is not shown", async () => {
    expect(
      await officialPrimaryName(sources({ defaultName: async () => "gone.qie" }), ME),
    ).toBeNull();
    expect(await officialPrimaryName(sources({}), ME)).toBeNull();
  });

  test("an outage throws rather than reading as no name", async () => {
    await expect(
      officialPrimaryName(
        sources({
          defaultName: async () => {
            throw new Error("rpc down");
          },
        }),
        ME,
      ),
    ).rejects.toThrow("rpc down");
  });

  test("ignores malformed names from the reverse contracts", async () => {
    let asked = 0;
    const n = await officialPrimaryName(
      sources({
        defaultName: async () => "evil‮.qie",
        freeName: async () => "no-tld",
        forward: async () => {
          asked++;
          return { address: ME, paid: true };
        },
      }),
      ME,
    );
    expect(n).toBeNull();
    expect(asked).toBe(0);
  });
});

describe("helpers", () => {
  test("plausibleName", () => {
    expect(plausibleName("qie.qie")).toBe(true);
    expect(plausibleName("a.b.qie")).toBe(false);
    expect(plausibleName(".qie")).toBe(false);
    expect(plausibleName("with space.qie")).toBe(false);
    expect(plausibleName("alice.eth")).toBe(false);
  });

  test('token id is keccak256("qie" ++ label), as QIE documents', () => {
    expect(nameTokenId("qie")).toBe(BigInt(keccak256(toHex("qieqie"))).toString());
  });
});
