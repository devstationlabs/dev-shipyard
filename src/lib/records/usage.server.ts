// Daily capacity for what DevStation pays for: the AI, the testnet drip, gas
// sponsorship, hosting published apps and the email it sends.
//
// The in-memory limiter (rateLimit.server.ts) stops a tight loop on one
// function instance, but every instance has its own count, so it cannot bound
// a day. These counters live in one shared document per service per UTC day
// (doc-store.server.ts, compare-and-swap), so a cap here is the same cap on
// every instance: the most a wallet, an address or everyone together can use
// today.
//
// Caps can be changed without a deploy through environment variables:
// USAGE_CAP_<SERVICE>_<GLOBAL|WALLET|IP>, e.g. USAGE_CAP_AI_GLOBAL=5000.
//
// "tokens" counts the AI's tokens rather than requests: input plus output,
// as the provider reports them (api.ai.ts). A request reserves what it could
// cost before the provider is called and settles to the real figure when the
// reply ends (takeAmount / adjustUsage). Its caps are AI_TOKENS_GLOBAL_DAY
// and AI_TOKENS_PER_WALLET_DAY (USAGE_CAP_TOKENS_IP for one network).
//
// IP addresses are stored hashed. So are email addresses: "mail" counts each
// recipient under the hash of its address, in the per-address slot
// (takeMailQuota), and its per-recipient cap is USAGE_CAP_MAIL_RECIPIENT.
//
// Services that give away value (the testnet drip, QIE's faucet fallback and
// mainnet gas sponsorship), and email (a flood of it would get DevStation's
// sending domain blocked), FAIL CLOSED: when no store exists, or a write keeps
// losing the compare-and-swap race, the request is refused rather than let
// through uncounted. The AI and publishing fail open, logged: an outage of the
// counter must not take them down, and their other limits still apply.
//
// Contention: a refused request writes nothing (its tally goes to a separate,
// best-effort document), and the busy services split their day into shards
// keyed by wallet (or address when there is no wallet), so concurrent users
// rarely race for one document. Value-moving services keep a single shard:
// their volume is low and their caps must be exact.

import { docStore, UNCHANGED, utcDay, type DocStore } from "./doc-store.server";
import { ipBucket } from "../rateLimit.server";

export type Service =
  | "ai"
  | "tokens"
  | "drip"
  | "sponsor"
  | "publish"
  | "qiefaucet"
  | "share"
  | "plugins"
  | "mail";
export const SERVICES: readonly Service[] = [
  "ai",
  "tokens",
  "drip",
  "sponsor",
  "publish",
  "qiefaucet",
  "share",
  "plugins",
  "mail",
];

/** Services whose quota must hold even when the counter is unavailable. */
export const FAIL_CLOSED: ReadonlySet<Service> = new Set(["drip", "sponsor", "qiefaucet", "mail"]);

/** Documents a service's day is split across. Per-wallet caps stay exact
 *  (a wallet always maps to one shard); the global cap is divided between
 *  shards, and a per-address cap applies within a shard. */
export const SHARDS: Record<Service, number> = {
  ai: 4,
  tokens: 4,
  publish: 2,
  drip: 1,
  sponsor: 1,
  qiefaucet: 1,
  share: 2,
  plugins: 1,
  mail: 1,
};

export interface Caps {
  /** Everyone together, per UTC day. */
  global: number;
  perWallet: number;
  perIp: number;
}

/** Sized for a hackathon: thousands of builders, a few heavy ones. */
export const DEFAULT_CAPS: Record<Service, Caps> = {
  ai: { global: 4000, perWallet: 150, perIp: 300 },
  // AI tokens (input + output). A heavy App Builder session is a few hundred
  // thousand; one network gets ten wallets' worth, since a hackathon venue
  // shares one address.
  tokens: { global: 20_000_000, perWallet: 400_000, perIp: 4_000_000 },
  drip: { global: 300, perWallet: 2, perIp: 6 },
  sponsor: { global: 200, perWallet: 4, perIp: 8 },
  publish: { global: 200, perWallet: 15, perIp: 30 },
  // QIE's own faucet, which the drip falls back to: QIE's budget, not
  // DevStation's, so DevStation asks it for little and never twice a day for
  // one wallet. Requests from DevStation's servers share one set of IPs at
  // QIE, so a flood here would get every DevStation user refused there.
  qiefaucet: { global: 60, perWallet: 1, perIp: 2 },
  // Project snapshots in Blobs, and plugin submissions someone reviews by hand.
  share: { global: 2000, perWallet: 100, perIp: 60 },
  plugins: { global: 100, perWallet: 10, perIp: 5 },
  // Every email the hackathon app sends (sign-in codes, notices, comment
  // mails): everyone together, and one recipient (perIp holds the
  // recipient's cap, see takeMailQuota). A recipient also gets at most 10
  // codes a day (users/model.ts).
  mail: { global: 2000, perWallet: 25, perIp: 25 },
};

/** The token budgets' own names, documented for the operator. The
 *  USAGE_CAP_TOKENS_* forms are honoured too. */
const TOKEN_CAP_ENV = {
  GLOBAL: "AI_TOKENS_GLOBAL_DAY",
  WALLET: "AI_TOKENS_PER_WALLET_DAY",
} as const;

export function capsFor(service: Service, env: NodeJS.ProcessEnv = process.env): Caps {
  const d = DEFAULT_CAPS[service];
  const read = (name: "GLOBAL" | "WALLET" | "IP" | "RECIPIENT", fallback: number) => {
    const raw =
      service === "tokens" && (name === "GLOBAL" || name === "WALLET")
        ? (env[TOKEN_CAP_ENV[name]] ?? env[`USAGE_CAP_TOKENS_${name}`])
        : env[`USAGE_CAP_${service.toUpperCase()}_${name}`];
    const n = raw === undefined || raw === "" ? NaN : Number(raw);
    return Number.isInteger(n) && n >= 0 ? n : fallback;
  };
  return {
    global: read("GLOBAL", d.global),
    perWallet: read("WALLET", d.perWallet),
    perIp: read(service === "mail" ? "RECIPIENT" : "IP", d.perIp),
  };
}

export interface UsageDoc {
  total: number;
  wallet: Record<string, number>;
  ip: Record<string, number>;
  /** Refused requests, by reason: how close to the edge the day ran. */
  refused?: Record<string, number>;
}

export type QuotaResult =
  | { ok: true; enforced: boolean }
  | { ok: false; reason: "global" | "wallet" | "ip" | "unavailable"; message: string };

/** IP addresses are kept only as a short hash (sha256, 16 hex). An IPv6
 *  address counts as its /64 (ipBucket), whichever of its addresses called:
 *  otherwise one subscriber could be a new "address" every request. Node's
 *  crypto is loaded on use: see doc-store.server.ts. */
export async function hashIp(ip: string): Promise<string> {
  const { createHash } = await import("node:crypto");
  return createHash("sha256")
    .update(`devstation:${ipBucket(ip)}`)
    .digest("hex")
    .slice(0, 16);
}

const MESSAGES: Record<Service, Record<"global" | "wallet" | "ip", string>> = {
  ai: {
    global: "DevStation's AI has reached today's capacity. It resets at 00:00 UTC.",
    wallet: "This wallet has used today's AI allowance. It resets at 00:00 UTC.",
    ip: "This connection has used today's AI allowance. It resets at 00:00 UTC.",
  },
  tokens: {
    global: "DevStation's AI has used today's token budget. It resets at 00:00 UTC.",
    wallet:
      "This wallet has used today's AI token allowance. It resets at 00:00 UTC. Shorter prompts and smaller changes use less of it.",
    ip: "This connection has used today's AI token allowance. It resets at 00:00 UTC.",
  },
  drip: {
    global: "Today's free test QIE is used up. Try QIE's faucet, or come back after 00:00 UTC.",
    wallet: "This wallet has had its free test QIE for today.",
    ip: "This connection has had its free test QIE for today.",
  },
  sponsor: {
    global: "Today's gas sponsorship is used up. Deploy with your own gas, or try after 00:00 UTC.",
    wallet: "This wallet has used today's sponsored gas.",
    ip: "This connection has used today's sponsored gas.",
  },
  publish: {
    global: "Publishing has reached today's capacity. Try again after 00:00 UTC.",
    wallet: "This wallet has published as many times as it can today.",
    ip: "This connection has published as many times as it can today.",
  },
  share: {
    global: "Sharing has reached today's capacity. Try again after 00:00 UTC.",
    wallet: "This wallet has shared as many projects as it can today.",
    ip: "This connection has shared as many projects as it can today.",
  },
  plugins: {
    global: "Plugin submissions are closed for today. Try again after 00:00 UTC.",
    wallet: "This wallet has submitted as many plugins as it can today.",
    ip: "This connection has submitted as many plugins as it can today.",
  },
  qiefaucet: {
    global: "Today's test QIE through QIE's faucet is used up. Try qie.digital/faucet directly.",
    wallet: "This wallet has already asked QIE's faucet today.",
    ip: "This connection has already asked QIE's faucet today.",
  },
  mail: {
    global:
      "DevStation has sent all the email it can today, so nothing was sent. Try again after 00:00 UTC.",
    wallet: "This address has had all the email DevStation sends it in a day. Try again tomorrow.",
    ip: "This address has had all the email DevStation sends it in a day. Try again tomorrow.",
  },
};

const UNAVAILABLE =
  "DevStation cannot check today's limit right now, so nothing was sent. Try again shortly.";

/** Pure: decide and record a use of `amount` (one request, or a number of
 *  tokens) against a day's document. Refused only when a cap is already
 *  reached: a reservation may take the count past it, and then nothing more
 *  is let through that day. `who.ip` is the address's hash (hashIp), never
 *  the address. */
export function applyUse(
  doc: UsageDoc | null,
  caps: Caps,
  who: { wallet?: string | null; ip?: string | null },
  amount = 1,
): { doc: UsageDoc; refused: "global" | "wallet" | "ip" | null } {
  const d: UsageDoc = doc
    ? {
        total: doc.total,
        wallet: { ...doc.wallet },
        ip: { ...doc.ip },
        refused: { ...doc.refused },
      }
    : { total: 0, wallet: {}, ip: {}, refused: {} };
  const w = who.wallet?.toLowerCase();
  const i = who.ip ?? undefined;
  let refused: "global" | "wallet" | "ip" | null = null;
  if (d.total >= caps.global) refused = "global";
  else if (w && (d.wallet[w] ?? 0) >= caps.perWallet) refused = "wallet";
  else if (i && (d.ip[i] ?? 0) >= caps.perIp) refused = "ip";
  if (refused) {
    d.refused = { ...d.refused, [refused]: (d.refused?.[refused] ?? 0) + 1 };
    return { doc: d, refused };
  }
  d.total += amount;
  if (w) d.wallet[w] = (d.wallet[w] ?? 0) + amount;
  if (i) d.ip[i] = (d.ip[i] ?? 0) + amount;
  return { doc: d, refused: null };
}

/** Pure: change a recorded use by `delta`, with no cap check: a refund
 *  (negative; the upstream failed, so nothing was spent) or a reservation
 *  settled to what was really used (either sign). Never below zero. */
export function applyAdjust(
  doc: UsageDoc | null,
  who: { wallet?: string | null; ip?: string | null },
  delta: number,
): UsageDoc {
  const d: UsageDoc = doc
    ? { ...doc, wallet: { ...doc.wallet }, ip: { ...doc.ip } }
    : { total: 0, wallet: {}, ip: {}, refused: {} };
  const w = who.wallet?.toLowerCase();
  const i = who.ip ?? undefined;
  d.total = Math.max(0, d.total + delta);
  if (w && (delta > 0 || d.wallet[w])) d.wallet[w] = Math.max(0, (d.wallet[w] ?? 0) + delta);
  if (i && (delta > 0 || d.ip[i])) d.ip[i] = Math.max(0, (d.ip[i] ?? 0) + delta);
  return d;
}

/** Pure: give one use back (the upstream failed, so nothing was spent). */
export function applyRefund(
  doc: UsageDoc | null,
  who: { wallet?: string | null; ip?: string | null },
): UsageDoc {
  return applyAdjust(doc, who, -1);
}

/** The shard a request counts in: by wallet, else by address hash. */
export function shardOf(service: Service, who: { wallet?: string | null; ip?: string | null }) {
  const n = SHARDS[service];
  if (n <= 1) return 0;
  const id = (who.wallet ?? who.ip ?? "").toLowerCase();
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % n;
}

/** A shard's caps: the global cap divided between shards (rounded up). */
export function shardCaps(service: Service, caps: Caps): Caps {
  const n = SHARDS[service];
  return n <= 1 ? caps : { ...caps, global: Math.ceil(caps.global / n) };
}

const usageKey = (service: Service, day: string, shard: number) =>
  shard === 0 ? `usage/${day}/${service}` : `usage/${day}/${service}-${shard}`;
const refusedKey = (service: Service, day: string) => `usage/${day}/${service}-refused`;

/**
 * Take one unit of today's capacity for `service`. Refused when today's
 * global, per-wallet or per-address cap is reached. When no store exists, or
 * it fails, value-moving services refuse (reason "unavailable"); the others
 * are allowed (enforced: false) with their other limits still applying.
 */
export function takeQuota(
  service: Service,
  who: { wallet?: string | null; ip?: string | null },
  /** The counters' store; looked up when left out (tests pass their own). */
  usage?: DocStore | null,
): Promise<QuotaResult> {
  return takeAmount(service, who, 1, usage);
}

/**
 * As takeQuota, for `amount` units at once: the AI's token reservation.
 * Refused when a cap is already reached; a reservation that takes the count
 * past a cap is allowed, and settled later with adjustUsage.
 */
export async function takeAmount(
  service: Service,
  who: { wallet?: string | null; ip?: string | null },
  amount: number,
  usage?: DocStore | null,
  day: string = utcDay(),
): Promise<QuotaResult> {
  const units = Math.max(0, Math.ceil(amount));
  const failClosed = FAIL_CLOSED.has(service);
  const store = usage === undefined ? await docStore("usage") : usage;
  if (!store) {
    if (failClosed) {
      console.error(`[devstation] no usage store: ${service} refused (fails closed)`);
      return { ok: false, reason: "unavailable", message: UNAVAILABLE };
    }
    return { ok: true, enforced: false };
  }
  const caps = shardCaps(service, capsFor(service));
  let refused: "global" | "wallet" | "ip" | null = null;
  try {
    const hashed = { wallet: who.wallet, ip: who.ip ? await hashIp(who.ip) : null };
    await store.updateIf<UsageDoc>(usageKey(service, day, shardOf(service, hashed)), (doc) => {
      const r = applyUse(doc, caps, hashed, units);
      refused = r.refused;
      // A refusal writes nothing to the shared counter.
      return r.refused ? UNCHANGED : r.doc;
    });
  } catch (err) {
    console.error(`[devstation] usage counter for ${service} failed:`, err);
    if (failClosed) return { ok: false, reason: "unavailable", message: UNAVAILABLE };
    return { ok: true, enforced: false };
  }
  if (refused) {
    const reason: "global" | "wallet" | "ip" = refused;
    // Best effort, on its own document: how close to the edge the day ran.
    void store
      .update<Record<string, number>>(refusedKey(service, day), (d) => ({
        ...d,
        [reason]: (d?.[reason] ?? 0) + 1,
      }))
      .catch(() => undefined);
    return { ok: false, reason, message: MESSAGES[service][reason] };
  }
  return { ok: true, enforced: true };
}

export function refundQuota(
  service: Service,
  who: { wallet?: string | null; ip?: string | null },
  usage?: DocStore | null,
): Promise<void> {
  return adjustUsage(service, who, -1, usage);
}

/**
 * Change a day's recorded use by `delta`, with no cap check: a refund
 * (negative), or a reservation settled to what was really used. `day` is the
 * day the use was taken on, so a reply that ends after midnight UTC settles
 * the reservation it made rather than the new day. Errors are logged.
 */
export async function adjustUsage(
  service: Service,
  who: { wallet?: string | null; ip?: string | null },
  delta: number,
  usage?: DocStore | null,
  day: string = utcDay(),
): Promise<void> {
  const change = Math.round(delta);
  if (!change) return;
  const store = usage === undefined ? await docStore("usage") : usage;
  if (!store) return;
  try {
    const hashed = { wallet: who.wallet, ip: who.ip ? await hashIp(who.ip) : null };
    await store.update<UsageDoc>(usageKey(service, day, shardOf(service, hashed)), (doc) =>
      applyAdjust(doc, hashed, change),
    );
  } catch (err) {
    console.error(`[devstation] usage adjustment for ${service} failed:`, err);
  }
}

/** Who an email counts against: its recipient, kept only as a hash (hashIp
 *  hashes whatever goes in the per-address slot). */
const recipient = (to: string) => ({ ip: `mail-to:${to.trim().toLowerCase()}` });

/** One email to `to` out of today's capacity: refused past the global or the
 *  per-recipient cap, and when the counter cannot be checked (fails closed). */
export function takeMailQuota(to: string, usage?: DocStore | null): Promise<QuotaResult> {
  return takeQuota("mail", recipient(to), usage);
}

/** Give an email back: it was not sent after all. */
export function refundMailQuota(to: string, usage?: DocStore | null): Promise<void> {
  return refundQuota("mail", recipient(to), usage);
}

export interface ServiceUsage {
  used: number;
  cap: number;
  wallets: number;
  refused: number;
}

/** Today's use of every service, for the status page. No wallets or
 *  addresses leave this function, only counts. */
export async function usageToday(): Promise<Record<Service, ServiceUsage> | null> {
  const store = await docStore("usage");
  if (!store) return null;
  const day = utcDay();
  const entries = await Promise.all(
    SERVICES.map(async (s) => {
      const keys = Array.from({ length: SHARDS[s] }, (_, i) => usageKey(s, day, i));
      const [docs, refusedDoc] = await Promise.all([
        Promise.all(keys.map((k) => store.get<UsageDoc>(k).catch(() => null))),
        store.get<Record<string, number>>(refusedKey(s, day)).catch(() => null),
      ]);
      const sum = (f: (d: UsageDoc) => number) => docs.reduce((a, d) => a + (d ? f(d) : 0), 0);
      const legacyRefused = sum((d) => Object.values(d.refused ?? {}).reduce((a, b) => a + b, 0));
      const usage: ServiceUsage = {
        used: sum((d) => d.total),
        cap: capsFor(s).global,
        wallets: sum((d) => Object.keys(d.wallet ?? {}).length),
        refused: legacyRefused + Object.values(refusedDoc ?? {}).reduce((a, b) => a + b, 0),
      };
      return [s, usage] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<Service, ServiceUsage>;
}
