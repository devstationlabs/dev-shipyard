import { beforeAll, describe, expect, test } from "bun:test";
import { bundleHash, type Bundle } from "./bundle";
import {
  listingKey,
  readListingFiles,
  storeListingFiles,
  type ListingChain,
  type ListingFacts,
  type ListingStore,
} from "./listing-files";
import {
  mainnetListingsFor,
  mainnetCopies,
  paidMainnetIndex,
  SOLD_ON_MAINNET,
  type ListingHashInfo,
} from "./mainnet-only";

// S9: testnet #1 and #2 carry the same files as Mainnet #1 (5 QUSDC) and #2
// (10 QIE). Buying the testnet copy with free test QIE must not unlock them.

const MAINNET = 1990;
const TESTNET = 1983;
const CREATOR = "0x598d380000000000000000000000000000000001";
const TEST_BUYER = "0x2222222222222222222222222222222222222222";
const MAINNET_BUYER = "0x3333333333333333333333333333333333333333";
const files: Bundle = {
  "contracts/Invoices.sol": "contract Invoices {}",
  "README.md": "# Invoices",
};
const ownFiles: Bundle = { "contracts/Other.sol": "contract Other {}" };
let hash = "";
let ownHash = "";

const h = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const info = (id: number, contentHash: string, extra: Partial<ListingHashInfo> = {}) => ({
  id,
  contentHash,
  price: 5n,
  active: true,
  hidden: false,
  ...extra,
});

describe("which listings are Mainnet only", () => {
  test("only active, visible, paid Mainnet listings count", () => {
    const index = paidMainnetIndex([
      info(1, h(1)),
      info(2, h(2), { price: 0n }),
      info(3, h(3), { active: false }),
      info(4, h(4), { hidden: true }),
      info(5, `0x${"0".repeat(64)}`),
      info(6, h(1).toUpperCase().replace("0X", "0x")),
    ]);
    expect([...index.keys()]).toEqual([h(1)]);
    expect(index.get(h(1))).toEqual([1, 6]);
  });

  test("a testnet listing with a paid Mainnet listing's files is Mainnet only, whatever its price", () => {
    const index = paidMainnetIndex([info(1, h(1)), info(2, h(2))]);
    const testnet = [
      info(1, h(1), { price: 5n * 10n ** 18n }), // 5 test QIE against 5 QUSDC
      info(2, h(2), { price: 10n * 10n ** 18n }), // the same raw price as Mainnet's
      info(3, h(9)),
    ];
    expect(mainnetCopies(TESTNET, testnet, index)).toEqual([
      { id: 1, mainnetId: 1 },
      { id: 2, mainnetId: 2 },
    ]);
    // A Mainnet listing is never "Mainnet only" against itself.
    expect(mainnetListingsFor(MAINNET, h(1), index)).toEqual([]);
  });
});

describe("the listing file server", () => {
  const facts = new Map<string, ListingFacts>();
  const mainnetAccess = new Set<string>();
  let mainnetDown = false;
  const chain: ListingChain = {
    async facts(chainId, id) {
      return facts.get(`${chainId}:${id}`) ?? null;
    },
    async hasAccess(chainId, id, wallet) {
      if (chainId === MAINNET) {
        if (mainnetDown) throw new Error("fetch failed");
        return mainnetAccess.has(`${id}:${wallet.toLowerCase()}`);
      }
      // Testnet: everyone who paid test QIE.
      return wallet.toLowerCase() === TEST_BUYER || wallet.toLowerCase() === CREATOR;
    },
    async soldOnMainnet(contentHash) {
      if (mainnetDown) throw new Error("fetch failed");
      return contentHash.toLowerCase() === hash.toLowerCase() ? [1] : [];
    },
  };
  const kept = new Map<string, string>();
  const store: ListingStore = {
    async read(key) {
      return kept.get(key) ?? null;
    },
    async write(key, value) {
      kept.set(key, value);
    },
  };

  beforeAll(async () => {
    hash = await bundleHash(files);
    ownHash = await bundleHash(ownFiles);
    facts.set(`${TESTNET}:1`, { creator: CREATOR, contentHash: hash, hidden: false });
    facts.set(`${TESTNET}:3`, { creator: CREATOR, contentHash: ownHash, hidden: false });
    facts.set(`${MAINNET}:1`, { creator: CREATOR, contentHash: hash, hidden: false });
    mainnetAccess.add(`1:${MAINNET_BUYER}`);
    // As if uploaded before this check existed.
    kept.set(listingKey(TESTNET, 1, hash), JSON.stringify(files));
  });

  test("refuses to store a testnet copy of a template sold on Mainnet", async () => {
    const r = await storeListingFiles({
      chain,
      store,
      chainId: TESTNET,
      id: 1,
      owner: CREATOR,
      files,
    });
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ reason: "sold_on_mainnet", message: SOLD_ON_MAINNET });
  });

  test("stores the same files for the Mainnet listing", async () => {
    const r = await storeListingFiles({
      chain,
      store,
      chainId: MAINNET,
      id: 1,
      owner: CREATOR,
      files,
    });
    expect(r.status).toBe(200);
  });

  test("refuses a testnet buyer who paid only test QIE", async () => {
    const r = await readListingFiles({ chain, store, chainId: TESTNET, id: 1, wallet: TEST_BUYER });
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ reason: "sold_on_mainnet" });
    expect(String(r.body.message)).toContain("sold on QIE Mainnet");
  });

  test("serves the testnet copy to a wallet that bought it on Mainnet", async () => {
    const r = await readListingFiles({
      chain,
      store,
      chainId: TESTNET,
      id: 1,
      wallet: MAINNET_BUYER,
    });
    // The testnet contract says no to this wallet: it never paid there.
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ reason: "no_access" });
    mainnetAccess.add(`1:${TEST_BUYER}`);
    const ok = await readListingFiles({
      chain,
      store,
      chainId: TESTNET,
      id: 1,
      wallet: TEST_BUYER,
    });
    mainnetAccess.delete(`1:${TEST_BUYER}`);
    expect(ok.status).toBe(200);
    expect(ok.body.files).toEqual(files);
  });

  test("testnet listings with their own files are untouched", async () => {
    const up = await storeListingFiles({
      chain,
      store,
      chainId: TESTNET,
      id: 3,
      owner: CREATOR,
      files: ownFiles,
    });
    expect(up.status).toBe(200);
    const r = await readListingFiles({ chain, store, chainId: TESTNET, id: 3, wallet: TEST_BUYER });
    expect(r.status).toBe(200);
  });

  test("fails closed when Mainnet cannot be asked", async () => {
    mainnetDown = true;
    const r = await readListingFiles({ chain, store, chainId: TESTNET, id: 1, wallet: TEST_BUYER });
    const own = await readListingFiles({
      chain,
      store,
      chainId: TESTNET,
      id: 3,
      wallet: TEST_BUYER,
    });
    mainnetDown = false;
    expect(r.status).toBe(503);
    expect(own.status).toBe(503);
  });
});
