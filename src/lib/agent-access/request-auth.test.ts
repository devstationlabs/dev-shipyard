import { describe, expect, it } from "bun:test";
import { agentStartMessage, signInChainId } from "./request-auth";

const base = {
  address: "0x635bc297809df139473bb80538dda168f2ae0f0c",
  issuedAt: Date.UTC(2026, 11, 17),
  domain: "devstation.qie.digital",
  nonce: "abcdef0123456789",
};

describe("sign-in message chain", () => {
  it("names the network the wallet is on", () => {
    expect(agentStartMessage({ ...base, chainId: 1983 })).toContain("\nChain ID: 1983\n");
    expect(agentStartMessage({ ...base, chainId: 1990 })).toContain("\nChain ID: 1990\n");
  });

  it("says Mainnet when no chain is given, as every message did before", () => {
    expect(agentStartMessage(base)).toContain("\nChain ID: 1990\n");
  });

  it("only ever names a QIE network", () => {
    expect(signInChainId(1983)).toBe(1983);
    expect(signInChainId(1990)).toBe(1990);
    expect(signInChainId(1)).toBe(1990);
    expect(signInChainId(undefined)).toBe(1990);
    expect(signInChainId(null)).toBe(1990);
  });

  it("signs different bytes on each network, so the server must use the same chain", () => {
    expect(agentStartMessage({ ...base, chainId: 1983 })).not.toBe(
      agentStartMessage({ ...base, chainId: 1990 }),
    );
  });
});
