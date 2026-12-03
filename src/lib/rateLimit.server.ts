// Minimal in-memory sliding-window rate limiter for server routes that proxy
// a paid/abusable upstream (AI provider keys, sponsor wallet gas). No
// database: consistent with the rest of this app's server-fn architecture -
// so this is best-effort: it resets on a cold start and doesn't share state
// across serverless instances. That's an acceptable trade for its purpose
// (blocking a naive tight-loop abuser), not a claim of hard, distributed
// rate limiting.
//
// IMPORTANT for anyone hardening this later: on a serverless host each
// concurrent function instance keeps its OWN map, so the effective limit is
// (configured limit x live instances), and it resets whenever an instance is
// recycled. Treat these numbers as friction, never as a security boundary.
// The hard, shared limits live elsewhere: daily quotas in
// records/usage.server.ts and, for the paying wallets (gas sponsor, testnet
// faucet), the send ledger in sponsor/ledger.server.ts, both on the shared
// document store.

interface Bucket {
  hits: number[]; // request timestamps (ms) within the current window
}

// Two maps. Shared keys (one bucket for everyone, such as "ai:global") are
// few and fixed by the code, so they are never evicted. They used to share
// one map with the per-client keys, evicted oldest-first at 5000 entries: a
// caller spraying fresh per-client keys pushed the global buckets out, and
// they started again at zero. Per-client keys are bounded and evicted least
// recently used.
const globalBuckets = new Map<string, Bucket>();
const buckets = new Map<string, Bucket>();

/** Per-client buckets kept at most; past it the least recently used goes. */
export const MAX_TRACKED_KEYS = 5000;

/** A key shared by every caller rather than one client's. By convention such
 *  keys end in ":global" ("ai:global", "drip:global", "topup:global"). */
export function isGlobalKey(key: string): boolean {
  return key === "global" || key.endsWith(":global");
}

function prune(bucket: Bucket, windowMs: number, now: number) {
  while (bucket.hits.length > 0 && now - bucket.hits[0] > windowMs) {
    bucket.hits.shift();
  }
}

/** The bucket for `key`, created on first use. A per-client bucket moves to
 *  the most recently used end of its map every time it is touched. */
function bucketFor(key: string): Bucket {
  if (isGlobalKey(key)) {
    let shared = globalBuckets.get(key);
    if (!shared) globalBuckets.set(key, (shared = { hits: [] }));
    return shared;
  }
  let bucket = buckets.get(key);
  if (bucket) {
    buckets.delete(key);
  } else {
    while (buckets.size >= MAX_TRACKED_KEYS) {
      const lru = buckets.keys().next().value;
      if (lru === undefined) break;
      buckets.delete(lru);
    }
    bucket = { hits: [] };
  }
  buckets.set(key, bucket);
  return bucket;
}

/** Give back the most recent hit on `key`: for a request that was let
 *  through but then failed on the server's side, so a person is not charged
 *  for an outage. */
export function refundRateLimit(key: string): void {
  (isGlobalKey(key) ? globalBuckets : buckets).get(key)?.hits.pop();
}

/**
 * Returns true if `key` is allowed to proceed under `limit` requests per
 * `windowMs`, recording this call as a hit when allowed.
 */
export function checkRateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = bucketFor(key);
  prune(bucket, windowMs, now);
  if (bucket.hits.length >= limit) return false;
  bucket.hits.push(now);
  return true;
}

/** For tests: how many per-client and shared buckets are held. */
export function trackedKeyCounts(): { client: number; global: number } {
  return { client: buckets.size, global: globalBuckets.size };
}

/** For tests: forget every bucket. */
export function resetRateLimitsForTests(): void {
  buckets.clear();
  globalBuckets.clear();
}

/** The eight 16-bit groups of an IPv6 address, or null when it is not one. */
function ipv6Groups(ip: string): number[] | null {
  let text = ip;
  // A dotted IPv4 tail (::ffff:1.2.3.4, 64:ff9b::1.2.3.4) is two groups.
  const lastColon = text.lastIndexOf(":");
  const tail = text.slice(lastColon + 1);
  if (tail.includes(".")) {
    const octets = tail.split(".");
    if (octets.length !== 4 || octets.some((o) => !/^\d{1,3}$/.test(o) || Number(o) > 255))
      return null;
    const [a, b, c, d] = octets.map(Number);
    text = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  let parts: string[];
  if (halves.length === 1) {
    parts = head;
  } else {
    const fill = 8 - head.length - rest.length;
    if (fill < 1) return null;
    parts = [...head, ...Array<string>(fill).fill("0"), ...rest];
  }
  if (parts.length !== 8 || parts.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return parts.map((g) => parseInt(g, 16));
}

/**
 * The part of a client address that limits are keyed on.
 *
 * IPv4: the address itself. IPv6: its /64, written "2001:db8:1:2::/64". One
 * subscriber is normally given a whole /64 (often far more), so keying on the
 * full address let one machine be 2^64 different clients, each with a fresh
 * allowance. An IPv4-mapped address (::ffff:1.2.3.4) is the IPv4 address it
 * maps. Anything that does not parse is returned trimmed and lower-cased.
 */
export function ipBucket(raw: string): string {
  let ip = raw.trim().toLowerCase();
  const bracketed = /^\[([^\]]+)\]/.exec(ip);
  if (bracketed) ip = bracketed[1];
  const zone = ip.indexOf("%");
  if (zone >= 0) ip = ip.slice(0, zone);
  if (!ip.includes(":")) return ip;
  const groups = ipv6Groups(ip);
  if (!groups) return ip;
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    return [groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255].join(".");
  }
  return `${groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(":")}::/64`;
}

/**
 * Running inside a Netlify function. NETLIFY is a BUILD variable and is not
 * reliably set when the function runs, so the runtime's own markers count
 * too: SITE_ID and the Blobs context are set for every function, and v2
 * functions get a global `Netlify` object. Vercel sets VERCEL at runtime, and
 * a Vercel deployment is never mistaken for Netlify (it would otherwise trust
 * a client-supplied x-nf-client-connection-ip).
 */
export function onNetlify(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.VERCEL) return false;
  return (
    !!env.NETLIFY ||
    !!env.SITE_ID ||
    !!env.NETLIFY_BLOBS_CONTEXT ||
    !!(globalThis as { Netlify?: unknown }).Netlify
  );
}

/**
 * The client's address, from the header the hosting platform itself sets.
 *
 * The leftmost X-Forwarded-For entry is whatever the client wrote there, so
 * keying limits on it let one caller be a new "IP" every request. The
 * platform headers below are overwritten by the edge and cannot be supplied by
 * a client. Failing those, the RIGHTMOST forwarded entry is the one the
 * nearest proxy appended, which is the only one in that list a client does not
 * control.
 *
 * An IPv6 address comes back as its /64 (ipBucket): the network one
 * subscriber is given, not one of its 2^64 addresses.
 */
export function clientKeyFromRequest(request: Request): string {
  const h = request.headers;
  // Only the header of the platform this is actually running on. Checking a
  // list in order let a client on Vercel send its own
  // x-nf-client-connection-ip and be a new "IP" every request, because Vercel
  // passes headers it does not own straight through.
  const platformHeader = onNetlify()
    ? "x-nf-client-connection-ip"
    : process.env.VERCEL
      ? "x-real-ip"
      : process.env.CF_PAGES || process.env.CLOUDFLARE
        ? "cf-connecting-ip"
        : process.env.FLY_APP_NAME
          ? "fly-client-ip"
          : process.env.CLIENT_IP_HEADER?.toLowerCase();
  if (platformHeader) {
    const value = h.get(platformHeader)?.split(",")[0]?.trim();
    if (value) return ipBucket(value);
  }
  const fwd = h.get("x-forwarded-for");
  if (fwd) {
    const parts = fwd
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length > 0) return ipBucket(parts[parts.length - 1]);
  }
  return "unknown";
}
