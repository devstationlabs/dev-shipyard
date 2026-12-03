import { createHmac, timingSafeEqual } from "node:crypto";
import { deployed } from "@/lib/deployed.server";
import { sessionSecret } from "@/lib/session-secret.server";

// The Coding Agent's session: which account is asking, and which workspaces
// this browser started.
//
// Issued by POST /api/agent/session from the DevStation account session (the
// same accounts as hackathon.devstation.online, lib/users), so the agent has
// no login of its own. The owner is accountAddress(email): the id every
// Coding Agent row in the database is keyed on.
//
// A sealed, httpOnly cookie rather than a database lookup on every request:
// the agent's routes are many and read the owner synchronously. It is short
// lived and renewed from the account session while the page is open, and
// signing out of DevStation clears it (api.auth.ts), so it never outlives the
// account session by more than its TTL.
//
// Its own cookie name: DevStation's wallet grant is `devstation_jobs`
// (lib/agent-access/claims.server.ts) and holds a wallet, not an account.

const MAX_CLAIMS = 30;
/** Renewed by the page every few minutes while it is open. */
const TTL_MS = 2 * 60 * 60 * 1000;

const HOST_PREFIX = deployed() ? "__Host-" : "";
export const CLAIM_COOKIE = `${HOST_PREFIX}devstation_agent`;

function sign(value: string): string {
  // Domain-separated from every other use of SESSION_SECRET.
  return createHmac("sha256", sessionSecret()).update(`agent-claims:${value}`).digest("base64url");
}

export interface ClaimPayload {
  /** Workspace ids this browser started. */
  ids: string[];
  /** The account (lib/auth/account.server.ts). */
  owner: string;
  /** The account's verified email. */
  email?: string;
  exp: number;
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
    // No SESSION_SECRET on a deployment: nothing verifies.
    return null;
  }
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString(),
    ) as Partial<ClaimPayload>;
    if (!Array.isArray(parsed.ids) || typeof parsed.exp !== "number") return null;
    if (parsed.exp < Date.now()) return null;
    return {
      ids: parsed.ids.filter((i) => typeof i === "string"),
      owner: parsed.owner ?? "",
      ...(typeof parsed.email === "string" && parsed.email ? { email: parsed.email } : {}),
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

/** Add one workspace id, keeping the newest MAX_CLAIMS (a cookie holds 4KB). */
export function withClaim(existing: ClaimPayload | null, id: string, owner: string): ClaimPayload {
  const ids = [...(existing?.ids ?? []).filter((i) => i !== id), id].slice(-MAX_CLAIMS);
  return {
    ids,
    owner,
    ...(existing?.owner === owner && existing.email ? { email: existing.email } : {}),
    exp: Date.now() + TTL_MS,
  };
}

/** Start or renew a session, keeping the workspace ids when the account is
 *  the same one (a different account starts with none). */
export function withOwner(
  existing: ClaimPayload | null,
  owner: string,
  email?: string,
): ClaimPayload {
  return {
    ids: existing?.owner === owner ? existing.ids : [],
    owner,
    ...(email ? { email } : {}),
    exp: Date.now() + TTL_MS,
  };
}

export function emailOf(claims: ClaimPayload | null): string | null {
  return claims?.email ? claims.email : null;
}

export function ownerOf(claims: ClaimPayload | null): string | null {
  return claims?.owner ? claims.owner : null;
}

export function holdsClaim(claims: ClaimPayload | null, id: string): boolean {
  return !!claims?.ids.includes(id);
}

const secureAttr = () => (HOST_PREFIX || process.env.NODE_ENV === "production" ? "; Secure" : "");

/** The Set-Cookie value: httpOnly, SameSite=Lax, __Host- and Secure when deployed. */
export function claimCookieHeader(claim: ClaimPayload): string {
  return `${CLAIM_COOKIE}=${sealClaims(claim)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(TTL_MS / 1000)}${secureAttr()}`;
}

/** Clears the session (sign-out). */
export function clearedClaimCookie(): string {
  return `${CLAIM_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr()}`;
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

/** The claims on a request. */
export function claimsOf(request: Request): ClaimPayload | null {
  return openClaims(readCookie(request.headers.get("cookie"), CLAIM_COOKIE));
}
