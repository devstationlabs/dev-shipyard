// Daily capacity for what DevStation pays for: the AI, the testnet drip, gas
// sponsorship and hosting published apps.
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
// IP addresses are stored hashed. When no store is available (a serverless
// host without Blobs) quotas are not enforced here and the in-memory limits
// and on-chain budgets remain; that is logged, not hidden.

import { docStore, utcDay } from "./doc-store.server";

export type Service = "ai" | "drip" | "sponsor" | "publish";
export const SERVICES: readonly Service[] = ["ai", "drip", "sponsor", "publish"];

export interface Caps {
  /** Everyone together, per UTC day. */
  global: number;
  perWallet: number;
  perIp: number;
}

/** Sized for a hackathon: thousands of builders, a few heavy ones. */
export const DEFAULT_CAPS: Record<Service, Caps> = {
  ai: { global: 4000, perWallet: 150, perIp: 300 },
  drip: { global: 300, perWallet: 2, perIp: 6 },
  sponsor: { global: 200, perWallet: 4, perIp: 8 },
  publish: { global: 200, perWallet: 15, perIp: 30 },
};

export function capsFor(service: Service, env: NodeJS.ProcessEnv = process.env): Caps {
  const d = DEFAULT_CAPS[service];
  const read = (name: string, fallback: number) => {
    const raw = env[`USAGE_CAP_${service.toUpperCase()}_${name}`];
    const n = raw === undefined ? NaN : Number(raw);
    return Number.isInteger(n) && n >= 0 ? n : fallback;
  };
  return {
    global: read("GLOBAL", d.global),
    perWallet: read("WALLET", d.perWallet),
    perIp: read("IP", d.perIp),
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
  | { ok: false; reason: "global" | "wallet" | "ip"; message: string };

/** IP addresses are kept only as a short hash (sha256, 16 hex). Node's
 *  crypto is loaded on use: see doc-store.server.ts. */
export async function hashIp(ip: string): Promise<string> {
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(`devstation:${ip}`).digest("hex").slice(0, 16);
}

const MESSAGES: Record<Service, Record<"global" | "wallet" | "ip", string>> = {
  ai: {
    global: "DevStation's AI has reached today's capacity. It resets at 00:00 UTC.",
    wallet: "This wallet has used today's AI allowance. It resets at 00:00 UTC.",
    ip: "This connection has used today's AI allowance. It resets at 00:00 UTC.",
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
};

/** Pure: decide and record one use against a day's document. `who.ip` is
 *  the address's hash (hashIp), never the address. */
export function applyUse(
  doc: UsageDoc | null,
  caps: Caps,
  who: { wallet?: string | null; ip?: string | null },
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
  d.total += 1;
  if (w) d.wallet[w] = (d.wallet[w] ?? 0) + 1;
  if (i) d.ip[i] = (d.ip[i] ?? 0) + 1;
  return { doc: d, refused: null };
}

/** Pure: give one use back (the upstream failed, so nothing was spent). */
export function applyRefund(
  doc: UsageDoc | null,
  who: { wallet?: string | null; ip?: string | null },
): UsageDoc {
  if (!doc) return { total: 0, wallet: {}, ip: {}, refused: {} };
  const d: UsageDoc = { ...doc, wallet: { ...doc.wallet }, ip: { ...doc.ip } };
  d.total = Math.max(0, d.total - 1);
  const w = who.wallet?.toLowerCase();
  const i = who.ip ?? undefined;
  if (w && d.wallet[w]) d.wallet[w] -= 1;
  if (i && d.ip[i]) d.ip[i] -= 1;
  return d;
}

const usageKey = (service: Service, day: string) => `usage/${day}/${service}`;

/**
 * Take one unit of today's capacity for `service`. Refused when today's
 * global, per-wallet or per-address cap is reached. When no store exists, or
 * it fails, the request is allowed (enforced: false) and the other limits
 * apply: an outage of the counter must not take the AI or the faucet down.
 */
export async function takeQuota(
  service: Service,
  who: { wallet?: string | null; ip?: string | null },
): Promise<QuotaResult> {
  const store = await docStore("usage");
  if (!store) return { ok: true, enforced: false };
  const caps = capsFor(service);
  let refused: "global" | "wallet" | "ip" | null = null;
  try {
    const hashed = { wallet: who.wallet, ip: who.ip ? await hashIp(who.ip) : null };
    await store.update<UsageDoc>(usageKey(service, utcDay()), (doc) => {
      const r = applyUse(doc, caps, hashed);
      refused = r.refused;
      return r.doc;
    });
  } catch (err) {
    console.error(`[devstation] usage counter for ${service} failed:`, err);
    return { ok: true, enforced: false };
  }
  if (refused) return { ok: false, reason: refused, message: MESSAGES[service][refused] };
  return { ok: true, enforced: true };
}

export async function refundQuota(
  service: Service,
  who: { wallet?: string | null; ip?: string | null },
): Promise<void> {
  const store = await docStore("usage");
  if (!store) return;
  try {
    const hashed = { wallet: who.wallet, ip: who.ip ? await hashIp(who.ip) : null };
    await store.update<UsageDoc>(usageKey(service, utcDay()), (doc) => applyRefund(doc, hashed));
  } catch (err) {
    console.error(`[devstation] usage refund for ${service} failed:`, err);
  }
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
  const docs = await Promise.all(
    SERVICES.map((s) => store.get<UsageDoc>(usageKey(s, day)).catch(() => null)),
  );
  return Object.fromEntries(
    SERVICES.map((s, i) => {
      const d = docs[i];
      return [
        s,
        {
          used: d?.total ?? 0,
          cap: capsFor(s).global,
          wallets: Object.keys(d?.wallet ?? {}).length,
          refused: Object.values(d?.refused ?? {}).reduce((a, b) => a + b, 0),
        },
      ];
    }),
  ) as Record<Service, ServiceUsage>;
}
