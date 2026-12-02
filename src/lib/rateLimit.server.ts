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
// For /api/sponsor-topup the real controls are the wallet signature
// (lib/sponsor/request-auth.ts) and the rolling 24h on-chain budget; for
// /api/ai it is the wallet grant plus per-wallet limits and the upstream
// provider's own quota. If you need a hard
// guarantee, move this to a shared store (Redis/Postgres) keyed the same way.

interface Bucket {
  hits: number[]; // request timestamps (ms) within the current window
}

const buckets = new Map<string, Bucket>();

// Bound memory: if this map somehow grows very large (many distinct IPs),
// drop the oldest-touched entries rather than growing unbounded.
const MAX_TRACKED_KEYS = 5000;

function prune(bucket: Bucket, windowMs: number, now: number) {
  while (bucket.hits.length > 0 && now - bucket.hits[0] > windowMs) {
    bucket.hits.shift();
  }
}

/**
 * Returns true if `key` is allowed to proceed under `limit` requests per
 * `windowMs`, recording this call as a hit when allowed.
 */
/** Give back the most recent hit on `key`: for a request that was let
 *  through but then failed on the server's side, so a person is not charged
 *  for an outage. */
export function refundRateLimit(key: string): void {
  buckets.get(key)?.hits.pop();
}

export function checkRateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket) {
    if (buckets.size >= MAX_TRACKED_KEYS) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey !== undefined) buckets.delete(oldestKey);
    }
    bucket = { hits: [] };
    buckets.set(key, bucket);
  }
  prune(bucket, windowMs, now);
  if (bucket.hits.length >= limit) return false;
  bucket.hits.push(now);
  return true;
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
    if (value) return value;
  }
  const fwd = h.get("x-forwarded-for");
  if (fwd) {
    const parts = fwd
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return "unknown";
}
