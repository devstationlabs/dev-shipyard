import https from "node:https";
import { SUPPORTED_CHAINS, chainConfig } from "@/lib/chains";

// Fetching block-explorer data when the explorer's certificate is broken.
//
// QIE's explorer certificates expired on 2026-08-30 and stayed expired. The
// service itself is fine: it answers normally once verification is skipped -
// but every server-side call failed with "certificate has expired", which took
// out the leaderboard, verification rate, ecosystem stats and address history.
//
// This always tries TLS STRICTLY first. A relaxed retry is OFF by default and
// only happens when the operator opts in with EXPLORER_ALLOW_INSECURE_TLS=1,
// and then only for a request that failed on the certificate specifically, to
// a host that appears in our own chain config. The moment the operator renews,
// the strict attempt succeeds and the fallback stops being reached.
//
// What is being traded, plainly: a relaxed request keeps its encryption but
// loses authentication, so an attacker positioned on the network path could
// serve false block data: a balance that is wrong, or a transaction shown as
// confirmed when it is not. That is why it is opt-in (it was once the
// default): a deployment should not silently accept unauthenticated chain
// data because a third party let a certificate lapse. Opting in is scoped to
// explorer reads (no credential is ever sent to these hosts), server-side
// only, and every host it is used for is logged.

/** Hostnames we will consider relaxing for: exactly the explorers this app
 *  ships, never an arbitrary URL a caller happens to pass in. */
function allowedHosts(): Set<string> {
  const hosts = new Set<string>();
  for (const chain of SUPPORTED_CHAINS) {
    for (const raw of [chainConfig(chain.id).explorerUrl, chainConfig(chain.id).explorerApiUrl]) {
      try {
        hosts.add(new URL(raw).hostname.toLowerCase());
      } catch {
        /* a malformed configured URL simply never matches */
      }
    }
  }
  return hosts;
}

/** Opt-in only. Anything other than an explicit "yes" (unset, empty, a typo)
 *  keeps verification on: the failure mode of a misconfiguration must be "the
 *  explorer is down", never "the explorer is unauthenticated". */
export function fallbackEnabled(): boolean {
  const raw = (process.env.EXPLORER_ALLOW_INSECURE_TLS ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

/** Certificate problems only. A DNS failure, a refused connection or a 500 must
 *  NOT trigger a retry with verification disabled: those are not certificate
 *  problems, and treating them as one would quietly widen the exemption. */
const CERT_ERRORS =
  /certificate has expired|CERT_HAS_EXPIRED|unable to verify the first certificate|self.signed certificate|UNABLE_TO_VERIFY_LEAF_SIGNATURE|DEPTH_ZERO_SELF_SIGNED_CERT|ERR_TLS_CERT_ALTNAME_INVALID/i;

function isCertError(e: unknown): boolean {
  const parts: string[] = [];
  let cur: unknown = e;
  for (let i = 0; i < 4 && cur; i++) {
    const err = cur as { message?: string; code?: string; cause?: unknown };
    if (err.message) parts.push(err.message);
    if (err.code) parts.push(err.code);
    cur = err.cause;
  }
  return CERT_ERRORS.test(parts.join(" "));
}

const warned = new Set<string>();

/** GET over https with verification disabled, via node:https because it behaves
 *  the same under Bun and under Node: Bun's own `tls` fetch option does not
 *  exist on the Netlify runtime, and undici is not a dependency. */
function insecureGet(url: string, headers: Record<string, string>): Promise<Response> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request(
      {
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        method: "GET",
        headers,
        rejectUnauthorized: false,
        timeout: 20_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () =>
          resolve(
            new Response(Buffer.concat(chunks), {
              status: res.statusCode ?? 502,
              headers: { "content-type": res.headers["content-type"] ?? "application/json" },
            }),
          ),
        );
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("explorer request timed out")));
    req.end();
  });
}

/** Whether a relaxed retry is permissible for this request at all.
 *
 *  Split out from fetchExplorer and exported so the guardrails can be tested
 *  directly. They used to be tested by calling the live QIE explorer and
 *  asserting it threw, which only held while QIE's certificate was expired.
 *  It was renewed on 2026-09-03 and both tests started failing, having never
 *  really tested this decision at all. A rule about what we permit should not
 *  depend on someone else's certificate being broken. */
export function mayRelax(url: string, method?: string): boolean {
  if (!fallbackEnabled()) return false;
  // Only GET is ever retried. A write with verification disabled is a
  // different risk entirely, and nothing here needs one.
  if (method && method.toUpperCase() !== "GET") return false;
  try {
    return allowedHosts().has(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** fetch() for explorer URLs, with the scoped certificate fallback above. */
/** How long one explorer call may take. */
export const EXPLORER_TIMEOUT_MS = 15_000;

export async function fetchExplorer(url: string, init?: RequestInit): Promise<Response> {
  // A stalled explorer must not hold a request until the hosting kills it.
  if (!init?.signal) init = { ...init, signal: AbortSignal.timeout(EXPLORER_TIMEOUT_MS) };
  try {
    return await fetch(url, init);
  } catch (e) {
    if (!isCertError(e)) throw e;
    if (!mayRelax(url, init?.method)) throw e;
    const host = new URL(url).hostname.toLowerCase();

    // Logged once per host per process (not per request, which would flood the
    // logs while a certificate stays broken) so it is visible that the opt-in
    // is actually being exercised, not just configured.
    if (!warned.has(host)) {
      warned.add(host);
      console.warn(
        `[explorer] ${host} has an invalid TLS certificate; EXPLORER_ALLOW_INSECURE_TLS is set, ` +
          `so read-only explorer calls continue with verification DISABLED. Unset it to stop this.`,
      );
    }
    const headers: Record<string, string> = { accept: "application/json" };
    const given = init?.headers;
    if (given && typeof given === "object" && !Array.isArray(given)) {
      for (const [k, v] of Object.entries(given as Record<string, string>)) headers[k] = v;
    }
    return insecureGet(url, headers);
  }
}

/* ─────── Proxy path validation ─────── */

// The explorer proxy (getExplorerData) lets the browser pick a path inside the
// explorer's Blockscout /api/v2 namespace. A prefix allowlist alone is not a
// boundary: "/blocks/%2e%2e/%2e%2e/admin" starts with "/blocks/" yet the WHATWG
// URL parser treats "%2e%2e" as "..", so it resolves to https://<explorer>/admin.
// So the path is decoded to a fixed point first, any dot segment or encoded
// separator is refused, and the URL that would actually be fetched is checked
// again after normalisation.

export const EXPLORER_API_ALLOWED =
  /^\/(stats|main-page|blocks|transactions|tokens|addresses|search|smart-contracts)(\/|\?|$)/;

const MAX_DECODE_ROUNDS = 4;

/** Decode until stable. null for malformed encoding, for anything still
 *  changing after a few rounds (nobody legitimately triple-encodes a block
 *  hash), and for an encoded "/" or "\\" at ANY level: those would let a
 *  segment that looks harmless now turn into a separator in some later
 *  decoder (the upstream's router, a proxy in front of it). */
function decodeToFixedPoint(raw: string): string | null {
  let cur = raw;
  for (let i = 0; i < MAX_DECODE_ROUNDS; i++) {
    if (/%(2f|5c)/i.test(cur)) return null;
    let next: string;
    try {
      next = decodeURIComponent(cur);
    } catch {
      return null;
    }
    if (next === cur) return cur;
    cur = next;
  }
  return null;
}

/** The absolute URL to fetch for `path` under `explorerUrl`/api/v2, or null if
 *  `path` is outside the allowed namespace in any form. */
export function explorerApiUrl(explorerUrl: string, path: string): string | null {
  if (!path.startsWith("/") || path.includes("#") || path.includes("\\")) return null;
  // Control characters (raw or once decoded, e.g. %00/%0a) have no place in a
  // Blockscout path and are a classic way to confuse a downstream parser.
  // eslint-disable-next-line no-control-regex
  const CONTROL = /[\u0000-\u001f\u007f]/;
  if (CONTROL.test(path)) return null;

  const q = path.indexOf("?");
  const rawPath = q === -1 ? path : path.slice(0, q);
  const decoded = decodeToFixedPoint(rawPath);
  if (decoded === null || CONTROL.test(decoded) || decoded.includes("\\")) return null;
  // Every segment after the leading "/" must be a real name: "." and ".."
  // (however they were spelled) are traversal, and an empty segment ("//") is
  // never a Blockscout route. A single trailing "/" is allowed.
  const segs = decoded.slice(1).split("/");
  if (segs.length > 1 && segs[segs.length - 1] === "") segs.pop();
  if (segs.some((s) => s === "" || s === "." || s === "..")) return null;
  if (!EXPLORER_API_ALLOWED.test(decoded) || !EXPLORER_API_ALLOWED.test(path)) return null;

  // Belt and braces: build the URL exactly as fetch() will see it and confirm
  // the normalised result is still on the explorer's origin, inside /api/v2,
  // under an allowed resource. If any check above has a gap, this catches it.
  let base: URL;
  let url: URL;
  try {
    base = new URL(explorerUrl);
    const prefix = `${base.pathname.replace(/\/$/, "")}/api/v2`;
    url = new URL(`${base.origin}${prefix}${path}`);
    if (url.origin !== base.origin) return null;
    if (!url.pathname.startsWith(`${prefix}/`)) return null;
    const rest = url.pathname.slice(prefix.length);
    if (!EXPLORER_API_ALLOWED.test(rest)) return null;
    const restDecoded = decodeToFixedPoint(rest);
    if (restDecoded === null || restDecoded.split("/").some((s) => s === "." || s === ".."))
      return null;
  } catch {
    return null;
  }
  return url.toString();
}
