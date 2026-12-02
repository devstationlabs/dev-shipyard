import { describe, expect, it } from "bun:test";
import {
  MARKET_CHAIN_IDS,
  marketIdSet,
  matchesNetwork,
  mergeByChain,
  needsNetworkSwitch,
  networkFullName,
  networkShortName,
  parseBrowseLayout,
  switchLabel,
} from "./networks";
import { listingId, parseListingId } from "./listing";

const MAINNET = 1990;
const TESTNET = 1983;

describe("networks", () => {
  it("reads Mainnet first, then Testnet", () => {
    expect(MARKET_CHAIN_IDS).toEqual([MAINNET, TESTNET]);
  });

  it("names each network for badges and buttons", () => {
    expect(networkShortName(MAINNET)).toBe("Mainnet");
    expect(networkShortName(TESTNET)).toBe("Testnet");
    expect(networkShortName(null)).toBeNull();
    expect(networkFullName(MAINNET)).toBe("QIE Mainnet");
    expect(networkFullName(TESTNET)).toBe("QIE Testnet");
  });
});

describe("merging listings across networks", () => {
  it("tags every row with the network it was read from, Mainnet first", () => {
    const merged = mergeByChain([
      { chainId: MAINNET, rows: [{ id: 1 }, { id: 2 }] },
      { chainId: TESTNET, rows: [{ id: 1 }] },
    ]);
    expect(merged).toEqual([
      { id: 1, chainId: MAINNET },
      { id: 2, chainId: MAINNET },
      { id: 1, chainId: TESTNET },
    ]);
  });

  it("keeps one network's listings when the other has not answered", () => {
    expect(
      mergeByChain([
        { chainId: MAINNET, rows: undefined },
        { chainId: TESTNET, rows: [{ id: 0 }] },
      ]),
    ).toEqual([{ id: 0, chainId: TESTNET }]);
    expect(mergeByChain([{ chainId: MAINNET, rows: null }])).toEqual([]);
  });

  it("overrides a stale network tag with the network actually read", () => {
    const merged = mergeByChain([{ chainId: TESTNET, rows: [{ id: 5, chainId: MAINNET }] }]);
    expect(merged[0].chainId).toBe(TESTNET);
  });

  it("gives the same listing number on two networks two different keys", () => {
    const merged = mergeByChain([
      { chainId: MAINNET, rows: [{ id: 3 }] },
      { chainId: TESTNET, rows: [{ id: 3 }] },
    ]);
    const keys = merged.map((row) => listingId("market", row.id, row.chainId));
    expect(keys).toEqual(["m-3", "m-1983-3"]);
    expect(new Set(keys).size).toBe(2);
    // Each key leads back to its own network.
    expect(keys.map((k) => parseListingId(k))).toEqual([
      { source: "market", key: 3, chainId: MAINNET },
      { source: "market", key: 3, chainId: TESTNET },
    ]);
  });

  it("turns each network's purchases into catalog ids", () => {
    const ids = marketIdSet([
      { chainId: MAINNET, ids: [1, 2] },
      { chainId: TESTNET, ids: [1] },
      { chainId: TESTNET, ids: undefined },
    ]);
    expect([...ids].sort()).toEqual(["m-1", "m-1983-1", "m-2"]);
    // A Testnet purchase does not unlock the Mainnet listing with that number.
    expect(marketIdSet([{ chainId: TESTNET, ids: [2] }]).has("m-2")).toBe(false);
  });
});

describe("the network filter", () => {
  it("shows everything under All", () => {
    expect(matchesNetwork(MAINNET, "all")).toBe(true);
    expect(matchesNetwork(TESTNET, "all")).toBe(true);
  });

  it("keeps each network's listings to its own filter", () => {
    expect(matchesNetwork(MAINNET, "mainnet")).toBe(true);
    expect(matchesNetwork(MAINNET, "testnet")).toBe(false);
    expect(matchesNetwork(TESTNET, "testnet")).toBe(true);
    expect(matchesNetwork(TESTNET, "mainnet")).toBe(false);
  });

  it("keeps built-ins, which deploy anywhere, in every filter", () => {
    expect(matchesNetwork(null, "mainnet")).toBe(true);
    expect(matchesNetwork(null, "testnet")).toBe(true);
  });
});

describe("paying on the listing's network", () => {
  it("asks a connected wallet on another network to switch", () => {
    expect(needsNetworkSwitch(TESTNET, MAINNET)).toBe(true);
    expect(needsNetworkSwitch(MAINNET, MAINNET)).toBe(false);
    // Nothing to switch without a wallet.
    expect(needsNetworkSwitch(undefined, MAINNET)).toBe(false);
  });

  it("says where the wallet is going on the button", () => {
    expect(switchLabel(MAINNET, "buy")).toBe("Switch to QIE Mainnet to buy");
    expect(switchLabel(TESTNET, "tip")).toBe("Switch to QIE Testnet to tip");
  });
});

describe("browse layout", () => {
  it("defaults to the list and remembers the grid", () => {
    expect(parseBrowseLayout(null)).toBe("list");
    expect(parseBrowseLayout("nonsense")).toBe("list");
    expect(parseBrowseLayout("list")).toBe("list");
    expect(parseBrowseLayout("grid")).toBe("grid");
  });
});
