import { grantOwner } from "@/lib/agent-access/claims.server";
import { createHash } from "node:crypto";
import { docStore } from "@/lib/records/doc-store.server";
import { codeMessage, mailConfigured, sendMail } from "@/lib/mail.server";
import { normaliseEmail, validEmail } from "@/lib/users/model";
import { codesMatch, hashWalletCode, newCode } from "@/lib/users/store.server";
import { hasSessionSecret } from "@/lib/session-secret.server";
import { GithubUnavailableError, githubFetch, readGithub } from "@/lib/github-fetch";

// The wallet behind a request, and what it is linked to: one GitHub account
// and one verified email, both kept in the console's own store.
//
// Shared by /api/account, the GitHub callback and the push route: all three
// need the same facts (which wallet signed, what it is linked to).

export interface GithubLink {
  id: number;
  login: string;
  linkedAt: number;
}

export interface AccountView {
  wallet: string;
  github: GithubLink | null;
  email: { address: string; verifiedAt: number } | null;
  pendingEmail: string | null;
}

/** The verified wallet behind this request, or null. One signature at
 *  /api/access issues the cookie; see api.access.ts. */
export function grantedOwner(request: Request): Promise<string | null> {
  return grantOwner(request.headers.get("cookie"));
}

// --- GitHub links, kept by the console itself ----------------------------------
//
// Which GitHub account a wallet is linked to lives in the console's own store
// (Netlify Blobs). One GitHub account per wallet and one wallet per GitHub
// account.

const walletKey = (w: string) => `wallet/${w.toLowerCase()}`;
const githubKey = (id: number) => `github/${id}`;
interface PendingEmail {
  address: string;
  codeHash: string;
  expiresAt: number;
  sentAt: number;
  attempts: number;
  /** Codes sent today (UTC), so one wallet cannot mail an inbox all day. */
  day: string;
  dayIssued: number;
}
interface WalletRow {
  github: GithubLink | null;
  email?: { address: string; verifiedAt: number } | null;
  pending?: PendingEmail | null;
}
interface GithubRow {
  wallet: string | null;
}

export type LinkResult =
  | { ok: true; github: GithubLink }
  | {
      ok: false;
      error: "wallet_linked" | "github_linked" | "bad_request" | "unavailable";
      message: string;
    };

export async function githubLinkOf(owner: string): Promise<GithubLink | null> {
  const store = await docStore("accounts");
  if (!store || !WALLET.test(owner)) return null;
  return (await store.get<WalletRow>(walletKey(owner)))?.github ?? null;
}

export async function linkGithub(
  owner: string,
  account: { id: number; login: string },
  now = Date.now(),
): Promise<LinkResult> {
  if (!/^0x[a-fA-F0-9]{40}$/.test(owner) || !Number.isSafeInteger(account.id) || !account.login)
    return {
      ok: false,
      error: "bad_request",
      message: "That is not a wallet and a GitHub account.",
    };
  const store = await docStore("accounts");
  if (!store)
    return { ok: false, error: "unavailable", message: "Accounts are unavailable right now." };
  const wallet = owner.toLowerCase();
  const mine = (await store.get<WalletRow>(walletKey(wallet)))?.github ?? null;
  if (mine && mine.id !== account.id)
    return {
      ok: false,
      error: "wallet_linked",
      message: `This wallet is linked to @${mine.login}. Unlink it first to connect a different GitHub account.`,
    };
  // Claim the GitHub account for this wallet, atomically.
  let taken = false;
  await store.update<GithubRow>(githubKey(account.id), (cur) => {
    taken = !!cur?.wallet && cur.wallet !== wallet;
    return taken ? cur! : { wallet };
  });
  if (taken)
    return {
      ok: false,
      error: "github_linked",
      message: `@${account.login} is already linked to another wallet.`,
    };
  const github: GithubLink = {
    id: account.id,
    login: account.login,
    linkedAt: mine?.linkedAt ?? now,
  };
  await store.update<WalletRow>(walletKey(wallet), (cur) => ({ ...cur, github }));
  return { ok: true, github };
}

export async function unlinkGithub(owner: string): Promise<void> {
  const store = await docStore("accounts");
  if (!store) return;
  const wallet = owner.toLowerCase();
  const mine = (await store.get<WalletRow>(walletKey(wallet)))?.github ?? null;
  await store.update<WalletRow>(walletKey(wallet), (cur) => ({ ...cur, github: null }));
  if (mine)
    await store.update<GithubRow>(githubKey(mine.id), (cur) =>
      cur?.wallet === wallet ? { wallet: null } : (cur ?? { wallet: null }),
    );
}

/** What a wallet is linked to. Null only when the store is unavailable. */
export async function accountOf(owner: string): Promise<AccountView | null> {
  const store = await docStore("accounts");
  if (!store || !WALLET.test(owner)) return null;
  const row = await store.get<WalletRow>(walletKey(owner));
  return view(owner, row);
}

function view(owner: string, row: WalletRow | null): AccountView {
  return {
    wallet: owner.toLowerCase(),
    github: row?.github ?? null,
    email: row?.email ?? null,
    pendingEmail: row?.pending?.address ?? null,
  };
}

// --- Email links ---------------------------------------------------------------
//
// A wallet proves an inbox with a six-digit code sent by Resend (mail.server).
// Only a keyed hash of the code is stored; it expires in 10 minutes, takes five
// guesses, and a wallet can ask for ten codes a day, one a minute. An address
// belongs to one wallet at a time.

const WALLET = /^0x[a-fA-F0-9]{40}$/;
const EMAIL_TTL_MS = 10 * 60_000;
const EMAIL_RESEND_MS = 60_000;
const EMAIL_ATTEMPTS = 5;
const EMAIL_PER_DAY = 10;
const emailKey = (address: string) =>
  `email/${createHash("sha256").update(normaliseEmail(address)).digest("hex")}`;
const today = (now: number) => new Date(now).toISOString().slice(0, 10);

export type EmailResult =
  | { ok: true; account: AccountView }
  | { ok: false; status: number; reason: string; message: string };

const no = (status: number, reason: string, message: string): EmailResult => ({
  ok: false,
  status,
  reason,
  message,
});

export function emailConfigured(): boolean {
  return mailConfigured();
}

/** Codes are keyed with SESSION_SECRET (users/store.server.ts): without it,
 *  on a deployment, none could be checked. */
const CODES_OFF = "Email codes are unavailable on this deployment right now.";

export async function startEmail(
  owner: string,
  raw: string,
  now = Date.now(),
  send: typeof sendMail = sendMail,
): Promise<EmailResult> {
  if (!validEmail(raw))
    return no(400, "invalid_email", "That does not look like an email address.");
  const store = await docStore("accounts");
  if (!store || !WALLET.test(owner))
    return no(503, "unavailable", "Accounts are unavailable right now.");
  if (!hasSessionSecret()) return no(503, "unavailable", CODES_OFF);
  const address = normaliseEmail(raw);
  const holder = (await store.get<{ wallet: string | null }>(emailKey(address)))?.wallet;
  if (holder && holder !== owner.toLowerCase())
    return no(409, "email_linked", "That email is linked to another wallet.");

  const code = newCode();
  let refusal: EmailResult | null = null;
  const row = await store.update<WalletRow>(walletKey(owner), (cur) => {
    refusal = null; // the change can run again when another write wins the race
    const p = cur?.pending;
    if (p && p.address === address && now - p.sentAt < EMAIL_RESEND_MS) {
      refusal = no(429, "too_soon", "A code went out a moment ago. Wait a minute to ask again.");
      return cur!;
    }
    const issued = p?.day === today(now) ? p.dayIssued : 0;
    if (issued >= EMAIL_PER_DAY) {
      refusal = no(429, "too_many", "Too many codes today. Try again tomorrow.");
      return cur!;
    }
    return {
      github: cur?.github ?? null,
      email: cur?.email ?? null,
      pending: {
        address,
        codeHash: hashWalletCode(owner, address, code),
        expiresAt: now + EMAIL_TTL_MS,
        sentAt: now,
        attempts: 0,
        day: today(now),
        dayIssued: issued + 1,
      },
    };
  });
  if (refusal) return refusal;
  // sendMail counts it against today's mail quota (records/usage.server.ts).
  const sent = await send({ to: address, ...codeMessage(code, "verify") });
  if (!sent.ok && sent.reason === "limited")
    return no(429, "mail_limited", sent.message ?? "Too much email today. Try again tomorrow.");
  if (!sent.ok)
    return no(
      503,
      "mail_failed",
      sent.reason === "not_configured"
        ? "Email is not set up on this deployment yet, so codes cannot be sent."
        : "The code could not be sent just now. Try again in a minute.",
    );
  return { ok: true, account: view(owner, row) };
}

export async function verifyEmail(
  owner: string,
  rawCode: string,
  now = Date.now(),
): Promise<EmailResult> {
  const store = await docStore("accounts");
  if (!store || !WALLET.test(owner))
    return no(503, "unavailable", "Accounts are unavailable right now.");
  if (!hasSessionSecret()) return no(503, "unavailable", CODES_OFF);
  const code = rawCode.trim();
  let outcome: EmailResult | null = null;
  let proved: string | null = null;
  await store.update<WalletRow>(walletKey(owner), (cur) => {
    outcome = null;
    proved = null;
    const p = cur?.pending;
    if (!p) {
      outcome = no(400, "no_code", "Ask for a code first.");
      return cur ?? { github: null };
    }
    if (p.expiresAt <= now) {
      outcome = no(400, "expired", "That code has expired. Ask for a new one.");
      return cur!;
    }
    if (p.attempts >= EMAIL_ATTEMPTS) {
      outcome = no(429, "too_many", "Too many wrong codes. Ask for a new one.");
      return cur!;
    }
    if (!/^\d{6}$/.test(code) || !codesMatch(p.codeHash, hashWalletCode(owner, p.address, code))) {
      outcome = no(400, "wrong", "That code is not right.");
      return { ...cur!, pending: { ...p, attempts: p.attempts + 1 } };
    }
    proved = p.address;
    return cur!;
  });
  if (outcome) return outcome;
  if (!proved) return no(400, "no_code", "Ask for a code first.");
  const address: string = proved;

  // Claim the address for this wallet, atomically.
  const wallet = owner.toLowerCase();
  let taken = false;
  await store.update<{ wallet: string | null }>(emailKey(address), (cur) => {
    taken = !!cur?.wallet && cur.wallet !== wallet;
    return taken ? cur! : { wallet };
  });
  if (taken) return no(409, "email_linked", "That email is linked to another wallet.");

  let previous: string | null = null;
  const row = await store.update<WalletRow>(walletKey(owner), (cur) => {
    previous = cur?.email?.address ?? null;
    return { github: cur?.github ?? null, email: { address, verifiedAt: now }, pending: null };
  });
  if (previous && previous !== address) await releaseEmail(previous, wallet);
  return { ok: true, account: view(owner, row) };
}

export async function unlinkEmail(owner: string): Promise<AccountView | null> {
  const store = await docStore("accounts");
  if (!store || !WALLET.test(owner)) return null;
  let previous: string | null = null;
  const row = await store.update<WalletRow>(walletKey(owner), (cur) => {
    previous = cur?.email?.address ?? null;
    return { github: cur?.github ?? null, email: null, pending: null };
  });
  if (previous) await releaseEmail(previous, owner.toLowerCase());
  return view(owner, row);
}

async function releaseEmail(address: string, wallet: string) {
  const store = await docStore("accounts");
  await store?.update<{ wallet: string | null }>(emailKey(address), (cur) =>
    cur?.wallet === wallet ? { wallet: null } : (cur ?? { wallet: null }),
  );
}

export interface GithubUser {
  id: number;
  login: string;
  avatarUrl: string;
  name: string | null;
}

/** Who a GitHub token belongs to. Null when GitHub rejects it (401), which is
 *  how a revoked token is told from a working one. When GitHub cannot be
 *  reached, times out (10 s) or fails on its side, throws
 *  GithubUnavailableError instead: that says nothing about the token, and
 *  treating it as "revoked" signed people out of GitHub whenever it was
 *  slow. */
export async function githubUser(token: string): Promise<GithubUser | null> {
  let res: Response;
  try {
    res = await githubFetch("https://api.github.com/user", {
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
      },
    });
  } catch (e) {
    if (e instanceof GithubUnavailableError) throw e;
    console.error("[devstation] GitHub /user failed:", e);
    throw new GithubUnavailableError();
  }
  if (res.status === 401) return null;
  if (!res.ok) {
    console.error(`[devstation] GitHub /user answered ${res.status}`);
    throw new GithubUnavailableError();
  }
  const u = (await readGithub(() => res.json()).catch((e) => {
    if (e instanceof GithubUnavailableError) throw e;
    return null;
  })) as {
    id?: number;
    login?: string;
    avatar_url?: string;
    name?: string | null;
  } | null;
  if (!u?.id || !u.login) return null;
  return { id: u.id, login: u.login, avatarUrl: u.avatar_url ?? "", name: u.name ?? null };
}
