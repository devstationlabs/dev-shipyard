import { deployed } from "./deployed.server";
import { sessionSecret as requireSessionSecret } from "./session-secret.server";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

// GitHub sign-in, server side.
//
// OAuth rather than a pasted token because an OAuth token can do the two things
// a fine-grained PAT cannot: create a repository (POST /user/repos) and read
// the signed-in account (GET /user), which is what collapses the flow to
// "connect once, then push".
//
// The access token is held in an httpOnly cookie and never reaches JavaScript,
// so the push has to run on the server. That is a deliberate reversal of the
// PAT design: a pasted PAT was the user's own secret and was best kept out of
// our infrastructure, whereas an OAuth token is issued TO this app and the
// server is where it belongs.

// In production every cookie is __Host- prefixed. Published apps live on
// sibling subdomains of the console, and a sibling can set a cookie for the
// parent domain ("cookie tossing"): plant its own OAuth state, and a visitor
// finishes sign-in into the attacker's GitHub account, then pushes their code
// there. Browsers refuse a __Host- cookie that names a Domain or lacks Secure,
// so a sibling cannot plant one.
const HOST_PREFIX = deployed() ? "__Host-" : "";
const COOKIE = `${HOST_PREFIX}devstation_gh`;
const STATE_COOKIE = `${HOST_PREFIX}devstation_gh_state`;
/** __Host- cookies are dropped unless Secure, whatever the request said. */
export function secureAttr(secure: boolean): string {
  return secure || HOST_PREFIX ? "; Secure" : "";
}
/** GitHub tokens do not expire on their own; this caps how long one session
 *  stays usable so an abandoned browser is not indefinitely authorised. */
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface GithubConfig {
  clientId: string;
  clientSecret: string;
  configured: boolean;
}

export function githubConfig(): GithubConfig {
  const e = process.env;
  const clientId = e.GITHUB_CLIENT_ID ?? "";
  const clientSecret = e.GITHUB_CLIENT_SECRET ?? "";
  // In production, sessions need their own secret (see signingKey): without
  // one GitHub sign-in is off rather than signed with a reused key.
  const keyed = !!sessionSecret() || !deployed();
  return { clientId, clientSecret, configured: !!clientId && !!clientSecret && keyed };
}

function sessionSecret(): string {
  return process.env.SESSION_SECRET || process.env.GITHUB_SESSION_SECRET || "";
}

/**
 * Key for the session cookie (signing and encryption) and the CSRF state.
 *
 * SESSION_SECRET (or the older GITHUB_SESSION_SECRET, still honoured so
 * existing deployments do not log everyone out). In production there is no
 * fallback: reusing the OAuth client secret meant a leak in either context
 * compromised both, so without a session secret GitHub sign-in reports itself
 * not configured (githubConfig) and this throws if reached anyway. Outside
 * production (local development, tests) the client secret is still accepted,
 * with a warning.
 */
let warnedAboutKeyReuse = false;
function signingKey(): string {
  const dedicated = sessionSecret();
  if (dedicated) return dedicated;
  if (deployed()) {
    // Throws MissingSessionSecretError, and says so in the server log.
    return requireSessionSecret();
  }
  const fallback = process.env.GITHUB_CLIENT_SECRET ?? "";
  if (!fallback) throw new Error("No SESSION_SECRET or GitHub client secret is set.");
  if (!warnedAboutKeyReuse) {
    warnedAboutKeyReuse = true;
    console.warn(
      "[devstation] No SESSION_SECRET is set; outside production GitHub sessions fall back to " +
        "the OAuth client secret. Production requires SESSION_SECRET.",
    );
  }
  return fallback;
}

/** A 256-bit key for one purpose, derived from the session secret so the
 *  encryption key and the signing key are never the same bytes. */
function purposeKey(purpose: string): Buffer {
  return createHash("sha256").update(`devstation:${purpose}:`).update(signingKey()).digest();
}

function sign(value: string): string {
  return createHmac("sha256", signingKey()).update(value).digest("base64url");
}

const SEALED_PREFIX = "v2.";

/**
 * The session cookie's value: the token and its expiry, ENCRYPTED with
 * AES-256-GCM (which also authenticates it, so a forged or altered cookie
 * cannot hand the server an attacker's token). The cookie is httpOnly, but
 * an encrypted value also keeps the token out of anything that logs or
 * copies cookies: browser extensions, proxies, crash reports.
 */
export function sealSession(token: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", purposeKey("github-session"), iv);
  const body = Buffer.concat([
    cipher.update(JSON.stringify({ token, exp: Date.now() + SESSION_TTL_MS }), "utf8"),
    cipher.final(),
  ]);
  return `${SEALED_PREFIX}${iv.toString("base64url")}.${Buffer.concat([body, cipher.getAuthTag()]).toString("base64url")}`;
}

function openSealed(raw: string): string | null {
  const [ivPart, bodyPart] = raw.slice(SEALED_PREFIX.length).split(".");
  if (!ivPart || !bodyPart) return null;
  try {
    const iv = Buffer.from(ivPart, "base64url");
    const all = Buffer.from(bodyPart, "base64url");
    if (iv.length !== 12 || all.length < 17) return null;
    const decipher = createDecipheriv("aes-256-gcm", purposeKey("github-session"), iv);
    decipher.setAuthTag(all.subarray(all.length - 16));
    const plain = Buffer.concat([
      decipher.update(all.subarray(0, all.length - 16)),
      decipher.final(),
    ]);
    const { token, exp } = JSON.parse(plain.toString("utf8")) as { token?: string; exp?: number };
    if (!token || !exp || exp < Date.now()) return null;
    return token;
  } catch {
    return null;
  }
}

export function openSession(raw: string | undefined): string | null {
  if (!raw) return null;
  if (raw.startsWith(SEALED_PREFIX)) return openSealed(raw);
  // A cookie from before sessions were encrypted (signed only): still read
  // until it expires, so nobody is signed out by the deploy. New sign-ins get
  // the encrypted form.
  const [payload, mac] = raw.split(".");
  if (!payload || !mac) return null;
  const expected = sign(payload);
  // Constant time: a leaky comparison here is a forgeable session.
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const { token, exp } = JSON.parse(Buffer.from(payload, "base64url").toString()) as {
      token?: string;
      exp?: number;
    };
    if (!token || !exp || exp < Date.now()) return null;
    return token;
  } catch {
    return null;
  }
}

export function newState(): string {
  const nonce = randomBytes(16).toString("base64url");
  return `${nonce}.${sign(nonce)}`;
}

export function stateValid(raw: string | undefined): boolean {
  if (!raw) return false;
  const [nonce, mac] = raw.split(".");
  if (!nonce || !mac) return false;
  const a = Buffer.from(mac);
  const b = Buffer.from(sign(nonce));
  return a.length === b.length && timingSafeEqual(a, b);
}

export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

export const COOKIE_NAME = COOKIE;
export const RETURN_COOKIE_NAME = `${HOST_PREFIX}devstation_gh_return`;

/** A path on this site to come back to after signing in, or null. Only a plain
 *  same-site path: anything else would make the sign-in an open redirect. */
export function safeReturnPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return null;
  if (raw.length > 200 || /[\s<>]/.test(raw)) return null;
  return raw;
}

export function returnCookie(path: string, secure: boolean): string {
  return `${RETURN_COOKIE_NAME}=${encodeURIComponent(path)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secureAttr(
    secure,
  )}`;
}
export const STATE_COOKIE_NAME = STATE_COOKIE;

export function sessionCookie(value: string, secure: boolean): string {
  // httpOnly: the token must never be readable from the page. SameSite=Lax so
  // it survives the redirect back from GitHub but is not sent cross-site.
  return `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(
    SESSION_TTL_MS / 1000,
  )}${secureAttr(secure)}`;
}

export function clearedCookie(name: string, secure: boolean): string {
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr(secure)}`;
}

export function stateCookie(value: string, secure: boolean): string {
  return `${STATE_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secureAttr(
    secure,
  )}`;
}

/** The callback URL for whichever origin the request arrived on, so the same
 *  build works on localhost, the branch deploy and production, each with its
 *  own registered OAuth app. */
export function callbackUrl(request: Request): string {
  return `${new URL(request.url).origin}/api/github/callback`;
}
