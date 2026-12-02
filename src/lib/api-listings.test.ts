import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLAIM_COOKIE, sealClaims, withOwner } from "@/lib/agent-access/claims.server";
import { bundleHash, type Bundle } from "@/lib/marketplace/bundle";
import {
  setListingChain,
  type ListingChain,
  type ListingFacts,
} from "@/lib/marketplace/listing-files";
import { Route } from "@/routes/api.listings";

// The marketplace publish flow against the real /api/listings handler: the
// creator uploads after publishing on chain, a buyer downloads after paying.
// The chain is a fake (who created what, who paid), the storage is a real
// folder on disk, the same code path a self-hosted console uses.

process.env.SESSION_SECRET ??= "test-secret-for-listings-tests-00000000000";

type Handler = (ctx: { request: Request }) => Promise<Response>;
const handlers = (
  Route as unknown as { options: { server: { handlers: Record<string, Handler> } } }
).options.server.handlers;

const CREATOR = "0x1111111111111111111111111111111111111111";
const BUYER = "0x2222222222222222222222222222222222222222";
const STRANGER = "0x3333333333333333333333333333333333333333";
const CHAIN = 1990;
const PAID = 7;
const FREE = 8;

const files: Bundle = { "contracts/Coin.sol": "contract Coin {}", "README.md": "# Coin" };
let hash: `0x${string}` = "0x";
const listings = new Map<number, ListingFacts & { price: bigint }>();
const purchases = new Set<string>();
let chainDown = false;

const fakeChain: ListingChain = {
  async facts(_chainId, id) {
    if (chainDown) throw new Error("fetch failed");
    return listings.get(id) ?? null;
  },
  async hasAccess(_chainId, id, wallet) {
    if (chainDown) throw new Error("fetch failed");
    const l = listings.get(id);
    if (!l) return false;
    if (wallet.toLowerCase() === l.creator.toLowerCase()) return true;
    if (l.hidden) return false;
    return l.price === 0n || purchases.has(`${id}:${wallet.toLowerCase()}`);
  },
  // Mirrors purchasesOf: the record of a purchase survives moderation.
  async purchased(_chainId, id, wallet) {
    if (chainDown) throw new Error("fetch failed");
    return purchases.has(`${id}:${wallet.toLowerCase()}`);
  },
};

const cookie = (owner: string) => `${CLAIM_COOKIE}=${sealClaims(withOwner(null, owner))}`;
let ip = 0;
function request(method: string, qs: string, opts: { as?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "x-forwarded-for": `10.0.0.${++ip % 250}` };
  if (opts.as) headers.cookie = cookie(opts.as);
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  return new Request(`https://console.devstation.online/api/listings${qs}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}
const upload = (as: string | undefined, id: number, body: Bundle = files) =>
  handlers.PUT({ request: request("PUT", "", { as, body: { chainId: CHAIN, id, files: body } }) });
const download = (as: string | undefined, id: number) =>
  handlers.GET({ request: request("GET", `?chainId=${CHAIN}&id=${id}`, { as }) });

let dir = "";
const savedEnv = { dir: process.env.LISTINGS_DIR, lambda: process.env.AWS_LAMBDA_FUNCTION_NAME };

beforeAll(async () => {
  hash = await bundleHash(files);
  dir = mkdtempSync(join(tmpdir(), "console-listings-"));
  process.env.LISTINGS_DIR = dir;
  listings.set(PAID, { creator: CREATOR, contentHash: hash, hidden: false, price: 5n });
  listings.set(FREE, { creator: CREATOR, contentHash: hash, hidden: false, price: 0n });
  setListingChain(fakeChain);
});

afterEach(() => {
  chainDown = false;
  process.env.LISTINGS_DIR = dir;
  if (savedEnv.lambda === undefined) delete process.env.AWS_LAMBDA_FUNCTION_NAME;
  else process.env.AWS_LAMBDA_FUNCTION_NAME = savedEnv.lambda;
});

afterAll(() => {
  setListingChain(null);
  rmSync(dir, { recursive: true, force: true });
  if (savedEnv.dir === undefined) delete process.env.LISTINGS_DIR;
  else process.env.LISTINGS_DIR = savedEnv.dir;
});

describe("publishing a listing's files", () => {
  test("a browser that has not signed is asked to sign", async () => {
    const res = await upload(undefined, PAID);
    expect(res.status).toBe(401);
    expect((await res.json()).reason).toBe("no_grant");
  });

  test("only the listing's creator can upload", async () => {
    const res = await upload(STRANGER, PAID);
    expect(res.status).toBe(403);
    expect((await res.json()).reason).toBe("not_creator");
  });

  test("files that do not match the on-chain hash are refused", async () => {
    const res = await upload(CREATOR, PAID, { "contracts/Coin.sol": "contract Other {}" });
    expect(res.status).toBe(409);
    expect((await res.json()).reason).toBe("hash_mismatch");
  });

  test("a listing that is not on chain is refused", async () => {
    const res = await upload(CREATOR, 999);
    expect(res.status).toBe(404);
  });

  test("an unreachable chain says so, instead of 'no such listing'", async () => {
    chainDown = true;
    const res = await upload(CREATOR, PAID);
    expect(res.status).toBe(503);
    expect((await res.json()).reason).toBe("chain_unreachable");
  });

  test("before upload, a buyer is told the files are not there yet", async () => {
    purchases.add(`${PAID}:${BUYER.toLowerCase()}`);
    const res = await download(BUYER, PAID);
    expect(res.status).toBe(404);
    expect((await res.json()).reason).toBe("not_uploaded");
  });

  test("the creator uploads, and the files are kept", async () => {
    const res = await upload(CREATOR, PAID);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, contentHash: hash });
  });
});

describe("downloading a listing's files", () => {
  test("a buyer who paid gets exactly the files listed", async () => {
    purchases.add(`${PAID}:${BUYER.toLowerCase()}`);
    const res = await download(BUYER, PAID);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.files).toEqual(files);
    expect(await bundleHash(body.files)).toBe(hash);
  });

  test("the creator can download their own listing", async () => {
    expect((await download(CREATOR, PAID)).status).toBe(200);
  });

  test("a paid listing asks an unsigned browser to sign, not to buy", async () => {
    const res = await download(undefined, PAID);
    expect(res.status).toBe(401);
    expect((await res.json()).reason).toBe("no_grant");
  });

  test("a signed wallet that has not paid is told to buy", async () => {
    const res = await download(STRANGER, PAID);
    expect(res.status).toBe(403);
    expect((await res.json()).reason).toBe("no_access");
  });

  test("a free listing downloads without signing", async () => {
    expect((await upload(CREATOR, FREE)).status).toBe(200);
    const res = await download(undefined, FREE);
    expect(res.status).toBe(200);
    expect((await res.json()).files).toEqual(files);
  });

  test("hiding a listing does not take it back from a buyer who paid", async () => {
    purchases.add(`${PAID}:${BUYER.toLowerCase()}`);
    const listing = listings.get(PAID)!;
    listings.set(PAID, { ...listing, hidden: true });
    try {
      const paid = await download(BUYER, PAID);
      expect(paid.status).toBe(200);
      expect((await paid.json()).files).toEqual(files);
      // Nobody new gets in while it is hidden.
      const stranger = await download(STRANGER, PAID);
      expect(stranger.status).toBe(403);
    } finally {
      listings.set(PAID, listing);
    }
  });
});

describe("storage", () => {
  test("a serverless host with no file storage refuses rather than losing files", async () => {
    delete process.env.LISTINGS_DIR;
    process.env.AWS_LAMBDA_FUNCTION_NAME = "server";
    const res = await upload(CREATOR, PAID);
    expect(res.status).toBe(503);
    expect((await res.json()).reason).toBe("storage_unavailable");
  });
});
