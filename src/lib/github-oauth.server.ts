import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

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
const HOST_PREFIX = process.env.NODE_ENV === "production" ? "__Host-" : "";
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
  return { clientId, clientSecret, configured: !!clientId && !!clientSecret };
}

/**
 * Signing key for the session cookie and the CSRF state.
 *
 * SESSION_SECRET first: one secret doing one job. The older
 * GITHUB_SESSION_SECRET is still honoured so existing deployments do not log
 * everyone out on the next deploy.
 *
 * The last fallback is the OAuth client secret. It is the right shape and it
 * is already server-only, which is why it was chosen, but reusing it means
 * rotating the OAuth app silently invalidates every session and a leak in
 * either context compromises both. It stays as a fallback rather than a
 * default, and says so once when it is used.
 */
let warnedAboutKeyReuse = false;
function signingKey(): string {
  const dedicated = process.env.SESSION_SECRET || process.env.GITHUB_SESSION_SECRET;
  if (dedicated) return dedicated;

  if (!warnedAboutKeyReuse) {
    warnedAboutKeyReuse = true;
    console.warn(
      "[devstation] No SESSION_SECRET is set, so GitHub sessions are signed with the OAuth " +
        "client secret. Set SESSION_SECRET: rotating the OAuth app currently signs everyone out.",
    );
  }
  return githubConfig().clientSecret;
}

function sign(value: string): string {
  return createHmac("sha256", signingKey()).update(value).digest("base64url");
}

/** Signed so a forged cookie cannot hand the server an attacker's token -
 *  every request that pushes code is authorised by this value. */
export function sealSession(token: string): string {
  const payload = Buffer.from(JSON.stringify({ token, exp: Date.now() + SESSION_TTL_MS })).toString(
    "base64url",
  );
  return `${payload}.${sign(payload)}`;
}

export function openSession(raw: string | undefined): string | null {
  if (!raw) return null;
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
