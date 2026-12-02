// Where accounts live: the "users" document store (Netlify Blobs in
// production). Keys:
//
//   user/<id>              the account (password as a scrypt hash only)
//   email/<sha256(email)>  { userId }: one account per address, enforced by
//                          compare-and-swap on this document
//   code/<sha256(email)>   the pending verification or reset code, hashed
//   session/<sha256(tok)>  a sign-in; the browser holds only the token
//
// Codes are hashed with a server secret, so a copy of the store reveals no
// usable code; session tokens are stored only as hashes, so it reveals no
// usable session either.

import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { docStore, type DocStore } from "@/lib/records/doc-store.server";
import {
  CODE_TTL_MS,
  SESSION_TTL_MS,
  normaliseEmail,
  type CodeChallenge,
  type CodePurpose,
  type User,
} from "./model";

export class EmailTakenError extends Error {}
class Missing extends Error {}

export interface Session {
  userId: string;
  epoch: number;
  createdAt: number;
  expiresAt: number;
  revoked?: boolean;
}

const sha = (v: string) => createHash("sha256").update(v).digest("hex");

let processKey: string | null = null;
function codeKey(): string {
  const configured = process.env.SESSION_SECRET || process.env.RUNNER_TOKEN;
  if (configured) return configured;
  if (!processKey) {
    processKey = randomBytes(32).toString("hex");
    console.warn(
      "[devstation] No SESSION_SECRET is set: hackathon sign-in codes use a per-process key.",
    );
  }
  return processKey;
}

export function hashCode(purpose: CodePurpose, email: string, code: string): string {
  return createHmac("sha256", codeKey())
    .update(`hackathon-code:${purpose}:${normaliseEmail(email)}:${code}`)
    .digest("hex");
}

export function codesMatch(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
}

export function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function newUserId(): string {
  return `u_${randomBytes(9)
    .toString("base64url")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")}`;
}

export class UserStore {
  constructor(private readonly docs: DocStore) {}

  byId(id: string): Promise<User | null> {
    if (!/^u_[a-z0-9]{4,40}$/.test(id)) return Promise.resolve(null);
    return this.docs.get<User>(`user/${id}`);
  }

  async byEmail(email: string): Promise<User | null> {
    const ref = await this.docs.get<{ userId: string }>(`email/${sha(normaliseEmail(email))}`);
    if (!ref) return null;
    const user = await this.byId(ref.userId);
    return user && user.email === normaliseEmail(email) ? user : null;
  }

  /** Save a new account; throws EmailTakenError if the address has one. */
  async create(user: User): Promise<User> {
    const emailKey = `email/${sha(user.email)}`;
    // Claim the address first. An index entry pointing at an account that was
    // never written (a failed earlier attempt) does not hold the address.
    const existing = await this.docs.get<{ userId: string }>(emailKey);
    if (existing && (await this.byId(existing.userId))) throw new EmailTakenError();
    await this.docs.update<{ userId: string }>(emailKey, (current) => {
      if (current && current.userId !== existing?.userId) throw new EmailTakenError();
      return { userId: user.id };
    });
    await this.docs.update<User>(`user/${user.id}`, () => user);
    return user;
  }

  update(id: string, change: (u: User) => User): Promise<User> {
    return this.docs.update<User>(`user/${id}`, (current) => {
      if (!current) throw new Error("No such account");
      return change(current);
    });
  }

  /** Link a wallet to an account: one account per wallet. Null when the
   *  wallet is already linked to someone else. */
  async linkWallet(userId: string, wallet: string, now: number): Promise<User | null> {
    const key = `wallet/${wallet.toLowerCase()}`;
    const holder = await this.docs.get<{ userId: string | null }>(key);
    if (holder?.userId && holder.userId !== userId && (await this.byId(holder.userId))?.wallet) {
      return null;
    }
    const me = await this.byId(userId);
    if (me?.wallet && me.wallet.address !== wallet.toLowerCase()) {
      await this.docs.update(`wallet/${me.wallet.address}`, () => ({ userId: null }));
    }
    let taken = false;
    await this.docs.update<{ userId: string | null }>(key, (current) => {
      if (current?.userId && current.userId !== userId && current.userId !== holder?.userId) {
        taken = true;
        return current;
      }
      return { userId };
    });
    if (taken) return null;
    return this.update(userId, (u) => ({
      ...u,
      wallet: { address: wallet.toLowerCase(), linkedAt: now },
      updatedAt: now,
    }));
  }

  async unlinkWallet(userId: string): Promise<User> {
    const me = await this.byId(userId);
    if (me?.wallet) await this.docs.update(`wallet/${me.wallet.address}`, () => ({ userId: null }));
    return this.update(userId, (u) => ({ ...u, wallet: undefined }));
  }

  /** The account a wallet is linked to, if any. */
  async byWallet(wallet: string): Promise<User | null> {
    const ref = await this.docs.get<{ userId: string | null }>(`wallet/${wallet.toLowerCase()}`);
    if (!ref?.userId) return null;
    const user = await this.byId(ref.userId);
    return user?.wallet?.address === wallet.toLowerCase() ? user : null;
  }

  code(email: string): Promise<CodeChallenge | null> {
    return this.docs.get<CodeChallenge>(`code/${sha(normaliseEmail(email))}`);
  }

  async putCode(
    email: string,
    purpose: CodePurpose,
    code: string,
    now: number,
  ): Promise<CodeChallenge> {
    const challenge: CodeChallenge = {
      purpose,
      codeHash: hashCode(purpose, email, code),
      expiresAt: now + CODE_TTL_MS,
      sentAt: now,
      attempts: 0,
    };
    await this.docs.update<CodeChallenge>(`code/${sha(normaliseEmail(email))}`, () => challenge);
    return challenge;
  }

  /** Change an existing document; does nothing when there is none. */
  private async patch<T>(key: string, change: (current: T) => T): Promise<void> {
    if (!(await this.docs.get<T>(key))) return;
    await this.docs
      .update<T>(key, (current) => {
        if (!current) throw new Missing();
        return change(current);
      })
      .catch((error) => {
        if (!(error instanceof Missing)) throw error;
      });
  }

  countAttempt(email: string): Promise<void> {
    return this.patch<CodeChallenge>(`code/${sha(normaliseEmail(email))}`, (c) => ({
      ...c,
      attempts: c.attempts + 1,
    }));
  }

  clearCode(email: string): Promise<void> {
    return this.patch<CodeChallenge>(`code/${sha(normaliseEmail(email))}`, (c) => ({
      ...c,
      expiresAt: 0,
    }));
  }

  /** Start a session; returns the token for the cookie. */
  async startSession(user: User, now: number): Promise<string> {
    const token = randomBytes(32).toString("base64url");
    await this.docs.update<Session>(`session/${sha(token)}`, () => ({
      userId: user.id,
      epoch: user.sessionEpoch,
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
    }));
    return token;
  }

  /** The account a session token belongs to, if the session is live. */
  async userForToken(token: string, now: number): Promise<User | null> {
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
    const session = await this.docs.get<Session>(`session/${sha(token)}`);
    if (!session || session.revoked || session.expiresAt <= now) return null;
    const user = await this.byId(session.userId);
    if (!user || user.sessionEpoch !== session.epoch) return null;
    return user;
  }

  async endSession(token: string): Promise<void> {
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return;
    await this.patch<Session>(`session/${sha(token)}`, (s) => ({ ...s, revoked: true }));
  }
}

export async function userStore(): Promise<UserStore | null> {
  const docs = await docStore("users");
  return docs ? new UserStore(docs) : null;
}
