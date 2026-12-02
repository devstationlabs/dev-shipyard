import { describe, expect, it } from "bun:test";
import { qieChainId } from "./chain-id";

describe("qieChainId", () => {
  it("accepts QIE Mainnet and Testnet only", () => {
    expect(qieChainId.safeParse(1990).success).toBe(true);
    expect(qieChainId.safeParse(1983).success).toBe(true);
    // chainConfig() would have answered Mainnet for these.
    for (const id of [1, 56, 0, -1, 1990.5]) expect(qieChainId.safeParse(id).success).toBe(false);
    expect(qieChainId.safeParse("1990").success).toBe(false);
  });
});
