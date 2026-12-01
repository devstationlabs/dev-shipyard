import { describe, expect, test } from "bun:test";
import { MAINNET_RPC_URLS, TESTNET_RPC_URLS, qieMainnet, qieTestnet } from "./chains";

// QIE's own guidance: rpc5mainnet first (the fastest), rpc1-4 behind it;
// testnet rpc1-5; rpc6testnet is down and must never be used.
describe("QIE RPC endpoints", () => {
  test("mainnet tries rpc5 first, then rpc1 to rpc4", () => {
    expect(MAINNET_RPC_URLS[0]).toBe("https://rpc5mainnet.qie.digital/");
    for (const n of [1, 2, 3, 4]) {
      expect(MAINNET_RPC_URLS).toContain(`https://rpc${n}mainnet.qie.digital/`);
    }
    expect(qieMainnet.rpcUrls.default.http).toEqual(MAINNET_RPC_URLS);
  });

  test("testnet uses rpc1 to rpc5 and never rpc6", () => {
    expect(TESTNET_RPC_URLS.slice(0, 5)).toEqual(
      [1, 2, 3, 4, 5].map((n) => `https://rpc${n}testnet.qie.digital/`),
    );
    expect(TESTNET_RPC_URLS.some((u) => u.includes("rpc6"))).toBe(false);
    expect(qieTestnet.rpcUrls.default.http).toEqual(TESTNET_RPC_URLS);
  });

  test("no endpoint is listed twice", () => {
    for (const list of [MAINNET_RPC_URLS, TESTNET_RPC_URLS]) {
      expect(new Set(list).size).toBe(list.length);
    }
  });
});
