// Where accounts live: the "users" document store (Netlify Blobs in
// production). Keys:
//
//   user/<id>              the account (password as a scrypt hash only)
//   email/<sha256(email)>  { userId }: one account per address, enforced by
//                          compare-and-swap on this document
//   code/<sha256(email)>   the pending verification and reset codes (one of
//                          each), hashed, and when the address was last emailed
//   session/<sha256(tok)>  a sign-in; the browser holds only the token
//
// A deleted account leaves a tombstone at user/<id> ({ id, deletedAt }: no
// email, name, profile or password hash). byId() treats it as no account, so
// every session for it stops working at once, and the address is freed.
//
// Codes are hashed with a server secret, so a copy of the store reveals no
// usable code; session tokens are stored only as hashes, so it reveals no
// usable session either.

import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { UNCHANGED, docStore, type DocStore } from "@/lib/records/doc-store.server";
import {
  CODES_PER_DAY,
  CODE_RESEND_MS,
  CODE_TTL_MS,
  NOTICE_EVERY_MS,
  SESSION_TTL_MS,
  checkCode,
  codesOf,
  lastSentAt,
  utcDay,
  type CodeCheck,
  normaliseEmail,
  type CodePurpose,
  type CodeRecord,
  type User,
} from "./model";

export class EmailTakenError extends Error {}

/** A code record in the current shape (an older one held a single code). */
function tidy(r: CodeRecord | null): CodeRecord {
  return {
    codes: codesOf(r),
    lastSentAt: lastSentAt(r),
    ...(r?.noticeAt ? { noticeAt: r.noticeAt } : {}),
    ...(r?.day ? { day: r.day, dayIssued: r.dayIssued ?? 0, dayWrong: r.dayWrong ?? 0 } : {}),
  };
}
class Missing extends Error {}

/** What a deleted account leaves behind (the store cannot remove a key). */
interface UserTombstone {
  id: string;
  deletedAt: number;
}
const liveUser = (raw: User | UserTombstone | null): User | null =>
  raw && !("deletedAt" in raw) && "email" in raw ? raw : null;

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
  const configured = process.env.SESSION_SECRET;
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

/** The same keyed hash, for the code that proves a wallet's email
 *  (accounts.server.ts). Scoped so neither kind of code works as the other. */
export function hashWalletCode(wallet: string, email: string, code: string): string {
  return createHmac("sha256", codeKey())
    .update(`wallet-email:${wallet.toLowerCase()}:${normaliseEmail(email)}:${code}`)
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

  async byId(id: string): Promise<User | null> {
    if (!/^u_[a-z0-9]{4,40}$/.test(id)) return null;
    return liveUser(await this.docs.get<User | UserTombstone>(`user/${id}`));
  }

  async byEmail(email: string): Promise<User | null> {
    const ref = await this.docs.get<{ userId: string | null }>(
      `email/${sha(normaliseEmail(email))}`,
    );
    if (!ref?.userId) return null;
    const user = await this.byId(ref.userId);
    return user && user.email === normaliseEmail(email) ? user : null;
  }

  /** Save a new account; throws EmailTakenError if the address has one. */
  async create(user: User): Promise<User> {
    const emailKey = `email/${sha(user.email)}`;
    // Claim the address first. An index entry pointing at an account that was
    // never written (a failed earlier attempt) does not hold the address.
    const existing = await this.docs.get<{ userId: string | null }>(emailKey);
    if (existing?.userId && (await this.byId(existing.userId))) throw new EmailTakenError();
    await this.docs.update<{ userId: string | null }>(emailKey, (current) => {
      if (current && current.userId !== existing?.userId) throw new EmailTakenError();
      return { userId: user.id };
    });
    await this.docs.update<User>(`user/${user.id}`, () => user);
    return user;
  }

  async update(id: string, change: (u: User) => User): Promise<User> {
    return (await this.docs.update<User | UserTombstone>(`user/${id}`, (current) => {
      const live = liveUser(current);
      // A deleted account stays deleted: a sign-in that read it a moment
      // before the deletion cannot write it back.
      if (!live) throw new Error("No such account");
      return change(live);
    })) as User;
  }

  /**
   * Delete an account: the record becomes a tombstone with nothing personal
   * in it, the address and the wallet are freed, and any pending code is
   * spent. Every session dies with it (userForToken needs a live account).
   * The account's hackathon data is removed first, by the caller
   * (account-deletion.server.ts).
   */
  async remove(id: string, now: number): Promise<void> {
    const me = await this.byId(id);
    if (!me) return;
    await this.docs.update<User | UserTombstone>(`user/${id}`, () => ({ id, deletedAt: now }));
    const free = (current: { userId: string | null } | null) =>
      current?.userId === id ? { userId: null } : UNCHANGED;
    await this.docs.updateIf<{ userId: string | null }>(`email/${sha(me.email)}`, free);
    if (me.wallet) await this.docs.updateIf(`wallet/${me.wallet.address}`, free);
    await this.patch<CodeRecord>(`code/${sha(me.email)}`, (c) => ({ ...tidy(c), codes: {} }));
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

  code(email: string): Promise<CodeRecord | null> {
    return this.docs.get<CodeRecord>(`code/${sha(normaliseEmail(email))}`);
  }

  /**
   * Send-side: store a new code for this address and purpose (a code for the
   * other purpose stays good). "too_soon" when anything was emailed to the
   * address in the last minute (CODE_RESEND_MS, whatever it was), "too_many"
   * when it has had CODES_PER_DAY codes today (the counters carry over from
   * code to code, so asking again does not reset them).
   */
  async putCode(
    email: string,
    purpose: CodePurpose,
    code: string,
    now: number,
  ): Promise<"stored" | "too_soon" | "too_many"> {
    const day = utcDay(now);
    let outcome: "stored" | "too_soon" | "too_many" = "too_many";
    await this.docs.updateIf<CodeRecord>(`code/${sha(normaliseEmail(email))}`, (prev) => {
      if (now - lastSentAt(prev) < CODE_RESEND_MS) {
        outcome = "too_soon";
        return UNCHANGED;
      }
      const sameDay = prev?.day === day;
      const issued = sameDay ? (prev?.dayIssued ?? 0) : 0;
      if (issued >= CODES_PER_DAY) {
        outcome = "too_many";
        return UNCHANGED;
      }
      outcome = "stored";
      return {
        ...tidy(prev),
        codes: {
          ...codesOf(prev),
          [purpose]: {
            purpose,
            codeHash: hashCode(purpose, email, code),
            expiresAt: now + CODE_TTL_MS,
            sentAt: now,
            attempts: 0,
          },
        },
        lastSentAt: now,
        day,
        dayIssued: issued + 1,
        dayWrong: sameDay ? (prev?.dayWrong ?? 0) : 0,
      };
    });
    return outcome;
  }

  /**
   * May the address be sent a "someone tried to sign up with your address"
   * notice now? At most one an hour (NOTICE_EVERY_MS). A notice does not hold
   * up a code: its reader may well ask for a reset code next. Records the
   * send when it may.
   */
  async takeNotice(email: string, now: number): Promise<boolean> {
    let ok = false;
    await this.docs.updateIf<CodeRecord>(`code/${sha(normaliseEmail(email))}`, (prev) => {
      ok = now - (prev?.noticeAt ?? 0) >= NOTICE_EVERY_MS;
      return ok ? { ...tidy(prev), noticeAt: now } : UNCHANGED;
    });
    return ok;
  }

  /**
   * Check a guess and record the outcome in ONE compare-and-swap write: a
   * right guess spends the code, a wrong one counts. Parallel guesses each
   * see the count the one before wrote, so the attempt limit holds however
   * many arrive at once, and a code works once.
   */
  async spendCode(
    email: string,
    purpose: CodePurpose,
    guess: string,
    now: number,
  ): Promise<CodeCheck> {
    let result: CodeCheck = "none";
    const key = `code/${sha(normaliseEmail(email))}`;
    await this.docs.updateIf<CodeRecord>(key, (rec) => {
      const codes = codesOf(rec);
      const c = codes[purpose] ?? null;
      const matches =
        !!c && /^\d{6}$/.test(guess) && codesMatch(c.codeHash, hashCode(purpose, email, guess));
      result = checkCode(
        c ? { ...c, day: rec?.day, dayWrong: rec?.dayWrong } : null,
        purpose,
        matches,
        now,
      );
      if (!rec || !c || result === "none" || result === "expired" || result === "too_many") {
        return UNCHANGED;
      }
      if (result === "ok")
        return { ...tidy(rec), codes: { ...codes, [purpose]: { ...c, expiresAt: 0 } } };
      const day = utcDay(now);
      return {
        ...tidy(rec),
        codes: { ...codes, [purpose]: { ...c, attempts: c.attempts + 1 } },
        day,
        dayWrong: (rec.day === day ? (rec.dayWrong ?? 0) : 0) + 1,
      };
    });
    return result;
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
