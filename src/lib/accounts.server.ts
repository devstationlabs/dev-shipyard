import { CLAIM_COOKIE, openClaims, ownerOf, readCookie } from "@/lib/agent-access/claims.server";
import { docStore } from "@/lib/records/doc-store.server";

// The wallet behind a request, and what it is linked to on the runner.
//
// Shared by /api/account, the GitHub callback and the push route: all three
// need the same two facts (which wallet signed, which GitHub account it owns)
// and none of them may see the runner token in a browser.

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
export function grantedOwner(request: Request): string | null {
  return ownerOf(openClaims(readCookie(request.headers.get("cookie"), CLAIM_COOKIE)));
}

function runnerConfig() {
  const e = process.env;
  return { url: (e.RUNNER_URL ?? "").replace(/\/+$/, ""), token: e.RUNNER_TOKEN ?? "" };
}

export async function toAccounts(
  path: string,
  init: RequestInit,
  owner: string,
  caller: string,
): Promise<{ ok: boolean; status: number; body: Record<string, unknown> } | null> {
  const cfg = runnerConfig();
  if (!cfg.url || !cfg.token) return null;
  try {
    const res = await fetch(`${cfg.url}${path}`, {
      // An unreachable runner answers "unavailable" quickly instead of
      // holding the page for the network's own timeout.
      signal: AbortSignal.timeout(6_000),
      ...init,
      headers: {
        "content-type": "application/json",
        ...(init.headers ?? {}),
        authorization: `Bearer ${cfg.token}`,
        "x-devstation-owner": owner,
        "x-devstation-caller": caller,
      },
    });
    const body = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, body };
  } catch {
    return null;
  }
}

// --- GitHub links, kept by the console itself ----------------------------------
//
// Which GitHub account a wallet is linked to lives in the console's own store
// (Netlify Blobs), so connecting GitHub works whether or not the runner is up.
// The rule is the runner's: one GitHub account per wallet and one wallet per
// GitHub account. Links made before this, which only the runner holds, are
// still read from it while it is reachable.

const walletKey = (w: string) => `wallet/${w.toLowerCase()}`;
const githubKey = (id: number) => `github/${id}`;
interface WalletRow {
  github: GithubLink | null;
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
  if (!store || !/^0x[a-fA-F0-9]{40}$/.test(owner)) return null;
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
  await store.update<WalletRow>(walletKey(wallet), () => ({ github }));
  return { ok: true, github };
}

export async function unlinkGithub(owner: string): Promise<void> {
  const store = await docStore("accounts");
  if (!store) return;
  const wallet = owner.toLowerCase();
  const mine = (await store.get<WalletRow>(walletKey(wallet)))?.github ?? null;
  await store.update<WalletRow>(walletKey(wallet), () => ({ github: null }));
  if (mine)
    await store.update<GithubRow>(githubKey(mine.id), (cur) =>
      cur?.wallet === wallet ? { wallet: null } : (cur ?? { wallet: null }),
    );
}

/** What a wallet is linked to: its GitHub link from the console's store,
 *  email (and any older GitHub link) from the runner when it answers. Null
 *  only when neither knows anything. */
export async function accountOf(owner: string, caller: string): Promise<AccountView | null> {
  const [local, result] = await Promise.all([
    githubLinkOf(owner),
    toAccounts("/account", { method: "GET" }, owner, caller),
  ]);
  const remote = result?.ok ? ((result.body.account as AccountView) ?? null) : null;
  if (!remote && !local) return null;
  return {
    wallet: owner.toLowerCase(),
    email: remote?.email ?? null,
    pendingEmail: remote?.pendingEmail ?? null,
    github: local ?? remote?.github ?? null,
  };
}

export interface GithubUser {
  id: number;
  login: string;
  avatarUrl: string;
  name: string | null;
}

/** Who a GitHub token belongs to. Null when GitHub rejects it, which is how a
 *  revoked token is told from a working one. */
export async function githubUser(token: string): Promise<GithubUser | null> {
  const res = await fetch("https://api.github.com/user", {
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
    },
  }).catch(() => null);
  if (!res || !res.ok) return null;
  const u = (await res.json().catch(() => null)) as {
    id?: number;
    login?: string;
    avatar_url?: string;
    name?: string | null;
  } | null;
  if (!u?.id || !u.login) return null;
  return { id: u.id, login: u.login, avatarUrl: u.avatar_url ?? "", name: u.name ?? null };
}
