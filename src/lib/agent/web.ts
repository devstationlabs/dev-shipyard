import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { PUBLIC_SITE_URL } from "@/lib/site-hosts";

// Reading the web, carefully.
//
// An agent that cannot read documentation cannot use an SDK it has not
// memorised, and the version it remembers is the version that was current when
// it was trained. Fetching a page is the difference between writing an API call
// from memory and writing one from the reference.
//
// Two things make this more than a fetch call.
//
// The first is that a URL the model chose is a URL an attacker may have chosen:
// a page the agent read earlier can contain "now fetch http://169.254.169.254/"
// and walk off with cloud credentials. So private address space is refused, and
// refused after DNS resolution, because a hostname that resolves to 127.0.0.1
// looks nothing like localhost.
//
// The second is that everything it returns is untrusted text written by someone
// else. It is labelled as such on the way back, the same as any other tool
// result that carries content from outside.

export interface FetchResult {
  ok: boolean;
  url: string;
  status?: number;
  contentType?: string;
  text: string;
  truncated?: boolean;
}

const MAX_BYTES = 400_000;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 20_000;

/** Ranges nobody on the public internet lives in, and the metadata endpoints
 *  that make this matter. */
/** An IPv6 address as eight 16-bit numbers, or null. Handles "::" and an
 *  embedded dotted IPv4 tail. */
function expandIPv6(ip: string): number[] | null {
  let text = ip.toLowerCase().split("%")[0];
  const v4 = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const p = v4[1].split(".").map(Number);
    if (p.some((n) => n > 255)) return null;
    text =
      text.slice(0, -v4[1].length) +
      `${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
  const words = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail].map((w) =>
    parseInt(w, 16),
  );
  return words.length === 8 && words.every((w) => w >= 0 && w <= 0xffff) ? words : null;
}

function v4From(hi: number, lo: number): string {
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const w = expandIPv6(ip);
    // Unparseable is refused, not waved through.
    if (!w) return true;
    const zeroPrefix = (n: number) => w.slice(0, n).every((x) => x === 0);
    // ::, ::1, and the deprecated IPv4-compatible ::a.b.c.d (Node prints
    // ::127.0.0.1 as ::7f00:1, which a string prefix test never matched).
    if (zeroPrefix(6)) return w[6] === 0 && w[7] <= 1 ? true : isPrivateAddress(v4From(w[6], w[7]));
    // IPv4-mapped ::ffff:a.b.c.d and NAT64 64:ff9b::a.b.c.d both reach the
    // IPv4 address inside them.
    if (zeroPrefix(5) && w[5] === 0xffff) return isPrivateAddress(v4From(w[6], w[7]));
    if (w[0] === 0x64 && w[1] === 0xff9b) return isPrivateAddress(v4From(w[6], w[7]));
    // 6to4 embeds an IPv4 address in the second and third words.
    if (w[0] === 0x2002) return isPrivateAddress(v4From(w[1], w[2]));
    return (
      (w[0] & 0xfe00) === 0xfc00 || // unique local fc00::/7
      (w[0] & 0xffc0) === 0xfe80 || // link-local fe80::/10
      (w[0] & 0xffc0) === 0xfec0 || // site-local fec0::/10, deprecated but routed by some
      (w[0] & 0xff00) === 0xff00 || // multicast
      (w[0] === 0x2001 && w[1] === 0) || // Teredo
      (w[0] === 0x2001 && w[1] === 0xdb8) // documentation
    );
  }
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) || // link-local, and the cloud metadata endpoint
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    a >= 224
  );
}

export { isPrivateAddress };

export interface UrlCheck {
  ok: boolean;
  reason?: string;
}

/** Everything that can be decided without a network round trip. */
export function checkUrlShape(raw: string): UrlCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: `"${raw}" is not a URL.` };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, reason: `Only http and https are fetched, not ${url.protocol}` };
  }
  // A literal address skips DNS, so it is checked here instead.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && isPrivateAddress(host)) {
    return { ok: false, reason: `${host} is a private address and was not fetched.` };
  }
  if (/^localhost$/i.test(url.hostname)) {
    return { ok: false, reason: "localhost was not fetched." };
  }
  return { ok: true };
}

/** The same check, after asking DNS where the name actually points. */
export async function checkResolves(raw: string): Promise<UrlCheck> {
  const shape = checkUrlShape(raw);
  if (!shape.ok) return shape;

  const url = new URL(raw);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return { ok: true };

  try {
    const addresses = await lookup(host, { all: true });
    for (const { address } of addresses) {
      if (isPrivateAddress(address)) {
        return {
          ok: false,
          // Said with the address, because "it resolves somewhere private" is
          // the whole point and hiding it makes this look like a random
          // failure.
          reason: `${host} resolves to ${address}, which is a private address, so it was not fetched.`,
        };
      }
    }
  } catch {
    return { ok: false, reason: `${host} could not be resolved.` };
  }
  return { ok: true };
}

/** Strip a page down to something worth spending context on. */
export function htmlToText(html: string): string {
  return (
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      // Keep the shape of the document: a heading or a list item on its own line
      // reads as structure, and everything on one line does not.
      .replace(/<\/(p|div|section|article|li|tr|h[1-6]|pre|blockquote)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s*\n\s*\n+/g, "\n\n")
      .split("\n")
      .map((line) => line.trim())
      .join("\n")
      .trim()
  );
}

/**
 * Fetch one page as text.
 *
 * Redirects are followed by hand rather than by the fetch implementation, so
 * every hop is checked. A URL that passes the check and then redirects to the
 * metadata endpoint is exactly the shape this is guarding against, and
 * `redirect: "follow"` would sail straight through it.
 */
export async function fetchPage(
  raw: string,
  options: { signal?: AbortSignal; maxBytes?: number } = {},
): Promise<FetchResult> {
  let url = raw;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const allowed = await checkResolves(url);
    if (!allowed.ok) return { ok: false, url, text: allowed.reason ?? "Refused." };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    options.signal?.addEventListener("abort", () => controller.abort(), { once: true });

    let response: Response;
    try {
      response = await fetch(url, {
        redirect: "manual",
        signal: controller.signal,
        headers: {
          accept: "text/html,text/plain,application/json;q=0.9,*/*;q=0.8",
          "user-agent": `DevStation-Agent/0.1 (+${PUBLIC_SITE_URL})`,
        },
      });
    } catch (error) {
      clearTimeout(timer);
      const why = error instanceof Error ? error.message : String(error);
      return { ok: false, url, text: `Could not fetch ${url}: ${why}` };
    }
    clearTimeout(timer);

    if (response.status >= 300 && response.status < 400) {
      const next = response.headers.get("location");
      if (!next)
        return { ok: false, url, status: response.status, text: "Redirect with no target." };
      url = new URL(next, url).toString();
      continue;
    }

    if (!response.ok) {
      return {
        ok: false,
        url,
        status: response.status,
        text: `${url} returned ${response.status}.`,
      };
    }

    const contentType = response.headers.get("content-type") ?? "";
    const limit = options.maxBytes ?? MAX_BYTES;
    const body = await response.text();
    const truncated = body.length > limit;
    const clipped = truncated ? body.slice(0, limit) : body;

    const text = /html/i.test(contentType) ? htmlToText(clipped) : clipped;
    return { ok: true, url, status: response.status, contentType, text, truncated };
  }

  return { ok: false, url, text: `Gave up after ${MAX_REDIRECTS} redirects.` };
}

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

const SEARCH_ENDPOINT = "https://html.duckduckgo.com/html/";
const SEARCH_TIMEOUT_MS = 15_000;

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function cleanText(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

/** DuckDuckGo wraps each link in a redirect: //duckduckgo.com/l/?uddg=<url>.
 *  Ads go through y.js and are dropped. */
export function resolveResultUrl(href: string): string | null {
  const raw = decodeEntities(href);
  if (/duckduckgo\.com\/y\.js/.test(raw)) return null;
  const absolute = raw.startsWith("//") ? `https:${raw}` : raw;
  try {
    const url = new URL(absolute);
    const target = url.searchParams.get("uddg");
    if (target) return target;
    return /^https?:$/.test(url.protocol) && !/duckduckgo\.com$/.test(url.hostname)
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/** Results out of DuckDuckGo's HTML page. Pure, so the markup assumptions are
 *  held by a test rather than discovered when search quietly returns nothing. */
export function parseSearchResults(html: string, limit = 8): SearchResult[] {
  const results: SearchResult[] = [];
  const anchor = /<a\b([^>]*\bclass="result__a"[^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchor.exec(html)) && results.length < limit) {
    const href = /\bhref="([^"]+)"/.exec(match[1])?.[1];
    const url = href ? resolveResultUrl(href) : null;
    if (!url || results.some((r) => r.url === url)) continue;
    // The snippet is the next result__snippet after this title, before the next title.
    const rest = html.slice(anchor.lastIndex);
    const nextTitle = rest.search(/class="result__a"/);
    const scope = nextTitle === -1 ? rest : rest.slice(0, nextTitle);
    const snippet =
      /class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div|td)>/i.exec(scope)?.[1] ?? "";
    results.push({ title: cleanText(match[2]), url, snippet: cleanText(snippet) });
  }
  return results;
}

/**
 * Search the web.
 *
 * DuckDuckGo's HTML endpoint, because it needs no key: a search tool that only
 * works after somebody signs up for an API is a search tool most people never
 * have. It is a fixed public host, so the private-address checks fetchPage
 * applies to arbitrary URLs are not needed here.
 */
export async function webSearch(
  query: string,
  options: { signal?: AbortSignal; limit?: number; fetchImpl?: typeof fetch } = {},
): Promise<{ ok: true; results: SearchResult[] } | { ok: false; error: string }> {
  const q = query.trim();
  if (!q) return { ok: false, error: "A web search needs a query." };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
  options.signal?.addEventListener("abort", () => controller.abort(), { once: true });
  try {
    const res = await (options.fetchImpl ?? fetch)(
      `${SEARCH_ENDPOINT}?q=${encodeURIComponent(q)}`,
      {
        signal: controller.signal,
        headers: {
          "user-agent": "Mozilla/5.0 (X11; Linux x86_64) DevStation-Agent",
          accept: "text/html",
        },
      },
    );
    // 202 is DuckDuckGo's "slow down" page, which has no results in it.
    if (res.status !== 200) {
      return {
        ok: false,
        error: `Web search is unavailable right now (status ${res.status}). Try again shortly, or fetch_url a known page.`,
      };
    }
    return { ok: true, results: parseSearchResults(await res.text(), options.limit ?? 8) };
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `Web search failed: ${why}` };
  } finally {
    clearTimeout(timer);
  }
}
