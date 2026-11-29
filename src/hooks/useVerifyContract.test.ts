import { describe, expect, it } from "bun:test";
import { explorerName } from "./useVerifyContract";
import { botMainnet, botTestnet, qieMainnet, qieTestnet } from "@/lib/chains";

describe("explorerName", () => {
  it("names each chain's own explorer, not QIE's for every chain", () => {
    expect(explorerName(qieMainnet.id)).toBe("the QIE Mainnet explorer");
    expect(explorerName(qieTestnet.id)).toBe("the QIE Testnet explorer");
    expect(explorerName(botMainnet.id)).toBe("the BOT Chain Mainnet explorer");
    expect(explorerName(botTestnet.id)).toBe("the BOT Chain Testnet explorer");
    expect(explorerName(1)).toBe("the block explorer");
  });
});
