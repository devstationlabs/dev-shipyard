import { beforeEach, describe, expect, it } from "bun:test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  CLAIM_COOKIE,
  clearEpochCacheForTests,
  grantOwner,
  openClaims,
  readCookie,
  revokeGrants,
  sealClaims,
  withOwner,
} from "./claims.server";
import { NonceSet } from "./nonces.server";
import { agentStartMessage, AGENT_SIG_TTL_MS } from "./request-auth";
import { Route as AccessRoute } from "@/routes/api.access";

// Signing out has to reach every copy of the grant, not just the cookie in
// this browser: a grant is a signed cookie, and one copied elsewhere (another
// device, a stolen jar) would otherwise work until it expired.

process.env.SESSION_SECRET ??= "test-secret-for-revocation-tests-000000000";

type Handler = (ctx: { request: Request }) => Promise<Response>;
const handlers = (
  AccessRoute as unknown as { options: { server: { handlers: Record<string, Handler> } } }
).options.server.handlers;

const HOST = "console.devstation.online";
let ip = 0;
function req(method: string, cookie?: string, body?: unknown) {
  const headers: Record<string, string> = {
    host: HOST,
    "content-type": "application/json",
    "x-forwarded-for": `10.66.0.${++ip}`,
  };
  if (cookie) headers.cookie = cookie;
  return new Request(`https://${HOST}/api/access`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Sign in at /api/access the way the page does; returns the Cookie header. */
async function signIn(account = privateKeyToAccount(generatePrivateKey())) {
  const issuedAt = Date.now();
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const signature = await account.signMessage({
    message: agentStartMessage({ address: account.address, issuedAt, domain: HOST, nonce }),
  });
  const res = await handlers.POST({
    request: req("POST", undefined, {
      address: account.address,
      signature,
      issuedAt,
      domain: HOST,
      nonce,
    }),
  });
  expect(res.status).toBe(200);
  const set = res.headers.get("set-cookie")!;
  return { account, cookie: set.split(";")[0] };
}

beforeEach(() => clearEpochCacheForTests());

describe("revoking a wallet's grants", () => {
  it("a grant issued before a sign-out stops working; one issued after works", async () => {
    const wallet = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
    const before = `${CLAIM_COOKIE}=${sealClaims(withOwner(null, wallet, 0))}`;
    expect(await grantOwner(before)).toBe(wallet);
    const epoch = await revokeGrants(wallet);
    expect(epoch).toBe(1);
    expect(await grantOwner(before)).toBeNull();
    const after = `${CLAIM_COOKIE}=${sealClaims(withOwner(null, wallet, epoch!))}`;
    expect(await grantOwner(after)).toBe(wallet);
  });

  it("another wallet's grants are untouched", async () => {
    const a = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
    const b = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
    const bCookie = `${CLAIM_COOKIE}=${sealClaims(withOwner(null, b, 0))}`;
    await revokeGrants(a);
    expect(await grantOwner(bCookie)).toBe(b);
  });

  it("an unreadable store refuses the grant rather than trusting it", async () => {
    const wallet = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
    const cookie = `${CLAIM_COOKIE}=${sealClaims(withOwner(null, wallet, 0))}`;
    const broken = {
      get: async () => {
        throw new Error("blobs down");
      },
    } as unknown as Parameters<typeof grantOwner>[1];
    expect(await grantOwner(cookie, broken)).toBeNull();
  });
});

describe("DELETE /api/access", () => {
  it("clears the cookie and kills a copy of it", async () => {
    const { account, cookie } = await signIn();
    const copy = cookie; // the same cookie, taken to another device
    expect(await grantOwner(copy)).toBe(account.address.toLowerCase());

    const out = await handlers.DELETE({
      request: req("DELETE", cookie, { wallet: account.address }),
    });
    expect(out.status).toBe(200);
    expect(await out.json()).toEqual({ ok: true, revoked: true });
    const cleared = out.headers.get("set-cookie")!;
    expect(cleared.startsWith(`${CLAIM_COOKIE}=;`)).toBe(true);
    expect(cleared).toContain("Max-Age=0");

    clearEpochCacheForTests(); // as another instance would see it
    expect(await grantOwner(copy)).toBeNull();
    const get = await handlers.GET({ request: req("GET", copy) });
    expect(await get.json()).toMatchObject({ granted: false, owner: null });

    // Signing in again works at once.
    const again = await signIn(account);
    expect(await grantOwner(again.cookie)).toBe(account.address.toLowerCase());
  });

  it("leaves a grant for a different wallet alone", async () => {
    const { account, cookie } = await signIn();
    const stranger = privateKeyToAccount(generatePrivateKey()).address;
    const out = await handlers.DELETE({ request: req("DELETE", cookie, { wallet: stranger }) });
    expect(await out.json()).toEqual({ ok: true, revoked: false });
    expect(out.headers.get("set-cookie")).toBeNull();
    expect(await grantOwner(cookie)).toBe(account.address.toLowerCase());
  });

  it("with no grant, just clears the cookie", async () => {
    const out = await handlers.DELETE({ request: req("DELETE") });
    expect(out.status).toBe(200);
    expect(await out.json()).toEqual({ ok: true, revoked: false });
  });

  it("a grant carries the epoch it was issued at", async () => {
    const { account, cookie } = await signIn();
    await revokeGrants(account.address);
    await revokeGrants(account.address);
    const fresh = await signIn(account);
    const claims = openClaims(readCookie(fresh.cookie, CLAIM_COOKIE));
    expect(claims?.ep).toBe(2);
    expect(await grantOwner(cookie)).toBeNull();
  });
});

describe("redeemed nonces", () => {
  it("refuse a replay while the signature is alive, and forget it after", () => {
    const set = new NonceSet(AGENT_SIG_TTL_MS);
    const t = 1_700_000_000_000;
    expect(set.redeem("n1", t, t)).toBe(true);
    expect(set.redeem("n1", t, t + 1000)).toBe(false);
    // The signature has expired, so nothing can replay it: the entry goes.
    expect(set.redeem("n2", t + AGENT_SIG_TTL_MS + 5_000, t + AGENT_SIG_TTL_MS + 5_000)).toBe(true);
    expect(set.size).toBe(1);
  });

  it("a flood never refuses everyone: past the cap the oldest entry goes", () => {
    const set = new NonceSet(AGENT_SIG_TTL_MS, 100);
    const t = 1_700_000_000_000;
    for (let i = 0; i < 250; i++) expect(set.redeem(`n${i}`, t, t)).toBe(true);
    expect(set.size).toBeLessThanOrEqual(100);
    // The newest are still remembered.
    expect(set.redeem("n249", t, t)).toBe(false);
  });
});
