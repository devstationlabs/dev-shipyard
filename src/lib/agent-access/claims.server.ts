import { deployed } from "../deployed.server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { sessionSecret } from "../session-secret.server";
import { docStore, type DocStore } from "../records/doc-store.server";

// The wallet grant: which wallet this browser signed in with.
//
// One signature at /api/access (api.access.ts) issues an httpOnly cookie that
// every operator-funded route checks. The cookie is signed, never read by
// JavaScript, and carries the wallet, so a request's owner is a verified fact
// rather than a field the caller filled in. It also carries job ids this
// browser started, from when agent runs were authorised the same way.
//
// A signed cookie cannot be taken back by itself, so each one also carries
// the wallet's revocation epoch at the time it was issued. Signing out
// (DELETE /api/access, sent when the wallet disconnects or the account
// changes) bumps that wallet's epoch in the shared document store, and every
// grant issued before it, including any copy of the cookie taken elsewhere,
// stops working. See grantOwner.

const MAX_CLAIMS = 30;
/** A day is generous and bounds how long a stolen cookie is worth anything,
 *  even before it is revoked. */
const TTL_MS = 24 * 60 * 60 * 1000;

/** __Host- in production so a published app on a sibling subdomain cannot
 *  plant its own grant in a visitor's browser. See github-oauth.server.ts. */
export const CLAIM_COOKIE = `${deployed() ? "__Host-" : ""}devstation_jobs`;

/**
 * Signed with SESSION_SECRET. On a deployment without it sessionSecret()
 * throws: no grant is issued and none verifies (openClaims answers null), and
 * the server log says why. Locally, a per-process key.
 */
function sign(value: string): string {
  return createHmac("sha256", sessionSecret()).update(value).digest("base64url");
}

export interface ClaimPayload {
  /** Job ids this browser started. */
  ids: string[];
  /** The wallet that signed for them, for attribution and for the runner. */
  owner: string;
  exp: number;
  /** The owner's revocation epoch when this was issued (absent: 0). */
  ep?: number;
}

export function sealClaims(claim: ClaimPayload): string {
  const payload = Buffer.from(JSON.stringify(claim)).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function openClaims(raw: string | undefined): ClaimPayload | null {
  if (!raw) return null;
  const [payload, mac] = raw.split(".");
  if (!payload || !mac) return null;
  let expected: string;
  try {
    expected = sign(payload);
  } catch {
    // No signing key on this deployment (logged by sessionSecret).
    return null;
  }
  // Constant time: a leaky comparison here is a forgeable claim.
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString(),
    ) as Partial<ClaimPayload>;
    if (!Array.isArray(parsed.ids) || typeof parsed.exp !== "number") return null;
    if (parsed.exp < Date.now()) return null;
    const ep = typeof parsed.ep === "number" && Number.isSafeInteger(parsed.ep) ? parsed.ep : 0;
    return {
      ids: parsed.ids.filter((i) => typeof i === "string"),
      owner: parsed.owner ?? "",
      exp: parsed.exp,
      ep,
    };
  } catch {
    return null;
  }
}

/** Add one id, keeping the newest MAX_CLAIMS. Bounded because a cookie has a
 *  4KB limit and an unbounded list would eventually stop being sent at all,
 *  locking a user out of their own runs. */
export function withClaim(existing: ClaimPayload | null, id: string, owner: string): ClaimPayload {
  const ids = [...(existing?.ids ?? []).filter((i) => i !== id), id].slice(-MAX_CLAIMS);
  return { ids, owner, exp: Date.now() + TTL_MS, ep: existing?.ep ?? 0 };
}

/** Start or renew a grant for `owner` at its current revocation epoch,
 *  keeping any job ids already held. */
export function withOwner(existing: ClaimPayload | null, owner: string, epoch = 0): ClaimPayload {
  return { ids: existing?.ids ?? [], owner, exp: Date.now() + TTL_MS, ep: epoch };
}

/** The wallet a grant names, or null when there is none. Checks the
 *  signature and expiry only: use grantOwner for a request, which also
 *  checks the grant has not been revoked. */
export function ownerOf(claims: ClaimPayload | null): string | null {
  // Only a wallet address is an owner. A repo-agent run once sealed the
  // literal "github" here, and any non-empty string was then accepted as a
  // signed-in wallet by every cost-bearing route.
  return claims?.owner && /^0x[0-9a-fA-F]{40}$/.test(claims.owner) ? claims.owner : null;
}

export function holdsClaim(claims: ClaimPayload | null, id: string): boolean {
  return !!claims?.ids.includes(id);
}

// --- Revocation ---------------------------------------------------------------

const epochKey = (wallet: string) => `epoch/${wallet.toLowerCase()}`;
/** Other instances learn of a revocation within this long. */
const EPOCH_CACHE_MS = 5_000;
const epochCache = new Map<string, { epoch: number; at: number }>();
let warnedNoStore = false;

/** The access store; tests pass their own. */
async function accessStore(store?: DocStore | null): Promise<DocStore | null> {
  return store === undefined ? docStore("access") : store;
}

/**
 * A wallet's current revocation epoch: grants carrying an older one are
 * revoked. 0 for a wallet that never signed out. Throws when the store cannot
 * be read and nothing recent is cached (callers refuse the grant).
 */
export async function currentEpoch(
  wallet: string,
  opts: { fresh?: boolean; store?: DocStore | null } = {},
): Promise<number> {
  const w = wallet.toLowerCase();
  const cached = epochCache.get(w);
  if (!opts.fresh && cached && Date.now() - cached.at < EPOCH_CACHE_MS) return cached.epoch;
  const store = await accessStore(opts.store);
  if (!store) {
    // No shared store (a serverless host without Blobs): revocation cannot
    // be recorded, so only the cookie's own expiry applies.
    if (!warnedNoStore) {
      warnedNoStore = true;
      console.warn("[devstation] No access store: wallet grants cannot be revoked here.");
    }
    return 0;
  }
  try {
    const doc = await store.get<{ epoch: number }>(epochKey(w));
    const epoch = typeof doc?.epoch === "number" ? doc.epoch : 0;
    epochCache.set(w, { epoch, at: Date.now() });
    return epoch;
  } catch (err) {
    // A stale answer is better than none for a short outage; with nothing
    // cached the grant is refused rather than trusted.
    if (cached && Date.now() - cached.at < 60_000) return cached.epoch;
    console.error("[devstation] grant revocation check failed:", err);
    throw err;
  }
}

/** Revoke every grant issued so far for `wallet`. Returns the new epoch, or
 *  null when there is no store to record it in. */
export async function revokeGrants(
  wallet: string,
  store?: DocStore | null,
): Promise<number | null> {
  const s = await accessStore(store);
  if (!s) return null;
  const w = wallet.toLowerCase();
  const saved = await s.update<{ epoch: number; at: number }>(epochKey(w), (cur) => ({
    epoch: (cur?.epoch ?? 0) + 1,
    at: Date.now(),
  }));
  epochCache.set(w, { epoch: saved.epoch, at: Date.now() });
  return saved.epoch;
}

/**
 * The verified, unrevoked wallet behind a Cookie header, or null. Every
 * route that spends the operator's money or acts for a wallet asks this.
 */
export async function grantOwner(
  cookieHeader: string | null | undefined,
  store?: DocStore | null,
): Promise<string | null> {
  const claims = openClaims(readCookie(cookieHeader, CLAIM_COOKIE));
  const owner = ownerOf(claims);
  if (!owner) return null;
  try {
    const epoch = await currentEpoch(owner, { store });
    return (claims?.ep ?? 0) >= epoch ? owner : null;
  } catch {
    return null;
  }
}

// --- Cookies --------------------------------------------------------------------

/** The Set-Cookie value. httpOnly so script cannot read it, SameSite=Lax so it
 *  is not sent from a third-party page, Secure outside development. */
export function claimCookieHeader(claim: ClaimPayload): string {
  const secure = deployed() ? "; Secure" : "";
  return `${CLAIM_COOKIE}=${sealClaims(claim)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(TTL_MS / 1000)}${secure}`;
}

/** The Set-Cookie value that removes the grant from this browser. */
export function clearClaimCookieHeader(): string {
  const secure = deployed() ? "; Secure" : "";
  return `${CLAIM_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

/** One cookie out of a Cookie header. */
export function readCookie(header: string | null | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return rest.join("=");
  }
  return undefined;
}

/** For tests: forget cached epochs. */
export function clearEpochCacheForTests(): void {
  epochCache.clear();
}
