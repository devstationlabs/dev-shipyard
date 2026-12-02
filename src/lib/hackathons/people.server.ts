import type { User } from "@/lib/users/model";
import { userStore } from "@/lib/users/store.server";
import { RuleError, isWallet } from "./model";

/**
 * People named in a request (judges, organisers, teammates) may be given by
 * email, account id or linked wallet; everything is stored as account ids,
 * the identity sessions carry. Anyone named must have a confirmed account.
 */
export async function resolvePeople(list: unknown, what: string): Promise<unknown> {
  if (!Array.isArray(list)) return list;
  const users = await userStore();
  const out: string[] = [];
  for (const raw of list) {
    if (typeof raw !== "string") return list; // the schema says what is wrong
    const v = raw.trim().toLowerCase();
    if (!v) continue;
    let user: User | null = null;
    if (/^u_[a-z0-9]{4,40}$/.test(v)) user = (await users?.byId(v)) ?? null;
    else if (v.includes("@")) user = (await users?.byEmail(v)) ?? null;
    else if (isWallet(v)) user = (await users?.byWallet(v)) ?? null;
    else throw new RuleError(400, `${what}: "${raw}" is not an email, account id or wallet.`);
    if (!user?.emailVerified) {
      throw new RuleError(
        400,
        `${what}: no DevStation Hackathons account for ${raw}. They need to sign up first${isWallet(v) ? " and link that wallet" : ""}.`,
      );
    }
    out.push(user.id);
  }
  return [...new Set(out)];
}
