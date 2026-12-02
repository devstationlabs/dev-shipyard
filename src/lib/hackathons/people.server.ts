import { validEmail, type User } from "@/lib/users/model";
import { userStore } from "@/lib/users/store.server";
import { RuleError, isWallet } from "./model";

/** Someone named in a request: an account (with the address typed, when
 *  they were named by email), or an address with no confirmed account. */
export type Named = { id: string; email?: string } | { pending: string };

/**
 * One person named in a request, by email, account id or linked wallet. An
 * account id or wallet that names no confirmed account is refused (both are
 * public, so saying so tells nothing). An address that names no confirmed
 * account is not refused: it comes back as `pending`, so the caller can
 * answer exactly as it does for an address that has one.
 */
export async function resolveNamed(raw: string, what: string): Promise<Named | null> {
  const v = raw.trim().toLowerCase();
  if (!v) return null;
  const users = await userStore();
  let user: User | null = null;
  if (/^u_[a-z0-9]{4,40}$/.test(v)) user = (await users?.byId(v)) ?? null;
  else if (v.includes("@")) {
    if (!validEmail(v)) throw new RuleError(400, `${what}: "${raw}" is not an email address.`);
    user = (await users?.byEmail(v)) ?? null;
    return user?.emailVerified ? { id: user.id, email: v } : { pending: v };
  } else if (isWallet(v)) user = (await users?.byWallet(v)) ?? null;
  else throw new RuleError(400, `${what}: "${raw}" is not an email, account id or wallet.`);
  if (!user?.emailVerified) {
    throw new RuleError(
      400,
      `${what}: no DevStation Hackathons account for ${raw}. They need to sign up first${isWallet(v) ? " and link that wallet" : ""}.`,
    );
  }
  return { id: user.id };
}

/**
 * People named in a request (judges, organisers, teammates) may be given by
 * email, account id or linked wallet; everything is stored as account ids,
 * the identity sessions carry.
 *
 * Whether an address has an account is never said: an address with no
 * confirmed account is left out without a word, so inviting one answers
 * exactly like inviting an account (event and project teammates; standing
 * teams keep it waiting instead, see api/teams). With `strict` (judges and
 * organisers, which only approved hosts set and which must not quietly lose
 * someone) it is refused with a plain message instead.
 */
export async function resolvePeople(
  list: unknown,
  what: string,
  opts: { strict?: boolean } = {},
): Promise<unknown> {
  if (!Array.isArray(list)) return list;
  const out: string[] = [];
  for (const raw of list) {
    if (typeof raw !== "string") return list; // the schema says what is wrong
    const named = await resolveNamed(raw, what);
    if (!named) continue;
    if ("pending" in named) {
      if (opts.strict)
        throw new RuleError(
          400,
          `${what}: no DevStation Hackathons account for ${raw.trim()}. They need to sign up first.`,
        );
      continue;
    }
    out.push(named.id);
  }
  return [...new Set(out)];
}
