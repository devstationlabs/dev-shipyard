// The Remix host: DevStation's second address, which serves the Remix IDE.
//
// Every request on that host lands here (server.ts), never in the console's
// routes:
//   /            Remix's own page, with DevStation's wallet script first in
//                <head> and frame-ancestors limited to the console
//   anything else  Remix's file at the same path, fetched from Remix's
//                deployment and passed through
//
// Passing files through (rather than copying Remix into this repository) keeps
// Remix current and the repository small. Remix's file names carry a content
// hash, so those are cached at the edge for a day and fetched once, not per
// visitor; its page is cached for a few minutes, so a Remix release reaches
// DevStation shortly after it reaches remix.live.

import { bridgeScript } from "./bridge-script";
import {
  REMIX_HEALTH_PATH,
  REMIX_HOST_PREFIX,
  REMIX_UPSTREAM,
  type RemixIdeConfig,
} from "./config";

export { REMIX_HEALTH_PATH };

const PAGE_TTL_MS = 5 * 60 * 1000;
let pageCache: { at: number; html: string } | null = null;
/** The page fetch in progress, shared by everyone asking while it runs: a
 *  burst of visitors after the cache expires makes one fetch, not one each. */
let pageInFlight: Promise<string> | null = null;

/** Remix's page with DevStation's wallet script added. Exported for tests. */
/**
 * Remix's own upsell pop-ups ("nudges": a paid plan's features, offered over
 * a backdrop that dims the whole IDE) are not shown inside DevStation. They
 * interrupt the work and sell a product DevStation does not offer.
 */
export const REMIX_PAGE_STYLE = ".nudge-modal-backdrop,.nudge-widget{display:none!important}";

export function patchRemixPage(html: string, parents: string[]): string {
  const script = `<style>${REMIX_PAGE_STYLE}</style><script>${bridgeScript(parents)}</script>`;
  const head = /<head[^>]*>/i.exec(html);
  if (!head) throw new Error("Remix's page has no <head>");
  const at = head.index + head[0].length;
  return html.slice(0, at) + script + html.slice(at);
}

/** Response headers that must not be passed on from Remix's host. */
const DROP = new Set([
  "content-encoding", // the body arrives decoded
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "set-cookie",
  "strict-transport-security",
  "alt-svc",
  "via",
  "x-github-request-id",
  "x-served-by",
  "x-cache",
  "x-cache-hits",
  "x-timer",
  "x-fastly-request-id",
  "x-proxy-cache",
  "content-security-policy",
  "x-frame-options",
]);

const HASHED = /[.-][0-9a-f]{12,}\.(js|css|wasm|woff2?|ttf|map)$|\.[0-9a-f]{16}\.js$/i;

function frameAncestors(config: RemixIdeConfig): string {
  return `frame-ancestors 'self' ${config.parents.join(" ")}`;
}

async function remixPage(config: RemixIdeConfig, fetcher: typeof fetch): Promise<string> {
  const now = Date.now();
  if (pageCache && now - pageCache.at < PAGE_TTL_MS) return pageCache.html;
  if (pageInFlight) return pageInFlight;
  pageInFlight = (async () => {
    const res = await fetcher(`${REMIX_UPSTREAM}/`, {
      headers: { accept: "text/html" },
      redirect: "follow",
    });
    if (!res.ok) throw new Error(`Remix answered ${res.status}`);
    const html = patchRemixPage(await res.text(), config.parents);
    pageCache = { at: now, html };
    return html;
  })().finally(() => {
    pageInFlight = null;
  });
  return pageInFlight;
}

/** For tests: forget the cached page. */
export function resetRemixPageCache() {
  pageCache = null;
  pageInFlight = null;
}

export async function serveRemixHost(
  request: Request,
  config: RemixIdeConfig,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }
  const url = new URL(request.url);
  // On Netlify every path on this host is forced to the server
  // (public/_redirects), so the console's static files never answer here. A
  // path under REMIX_HOST_PREFIX (an earlier form of that rule) is accepted too.
  if (url.pathname === REMIX_HOST_PREFIX || url.pathname.startsWith(`${REMIX_HOST_PREFIX}/`)) {
    url.pathname = url.pathname.slice(REMIX_HOST_PREFIX.length) || "/";
  }

  if (url.pathname === REMIX_HEALTH_PATH) {
    return new Response("devstation-remix-host", {
      status: 200,
      headers: { "content-type": "text/plain", "cache-control": "no-store" },
    });
  }

  if (url.pathname === "/" || url.pathname === "/index.html") {
    try {
      const html = await remixPage(config, fetcher);
      return new Response(request.method === "HEAD" ? null : html, {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": frameAncestors(config),
          "cache-control": "no-store",
          "referrer-policy": "strict-origin-when-cross-origin",
          "x-content-type-options": "nosniff",
        },
      });
    } catch (error) {
      console.error("Remix host:", error);
      return new Response(
        '<!doctype html><meta charset=utf-8><title>Remix IDE</title><body style="font:14px system-ui;padding:2rem;background:#0d1117;color:#c9d1d9">Remix IDE could not be loaded just now. Reload to try again.</body>',
        {
          status: 502,
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
        },
      );
    }
  }

  let upstream: Response;
  try {
    upstream = await fetcher(`${REMIX_UPSTREAM}${url.pathname}${url.search}`, {
      method: request.method,
      headers: { accept: request.headers.get("accept") ?? "*/*" },
      redirect: "follow",
    });
  } catch {
    return new Response("Remix IDE file unavailable", { status: 502 });
  }

  const headers = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!DROP.has(key.toLowerCase())) headers.set(key, value);
  });
  if (upstream.ok) {
    const ttl = HASHED.test(url.pathname) ? 86400 : 600;
    headers.set("cache-control", `public, max-age=${ttl}`);
    // Edge caches (Netlify, Vercel) keep it, so Remix is fetched once per file.
    headers.set("cdn-cache-control", `public, max-age=${ttl}, stale-while-revalidate=86400`);
    // Netlify: one cached copy shared by all its edge nodes, rather than one
    // fetch from Remix per node.
    headers.set(
      "netlify-cdn-cache-control",
      `public, durable, max-age=${ttl}, stale-while-revalidate=86400`,
    );
  } else {
    headers.set("cache-control", "no-store");
  }
  if ((headers.get("content-type") ?? "").includes("text/html")) {
    // Remix frames its own plugin pages; nothing else may.
    headers.set("content-security-policy", frameAncestors(config));
  }
  // Remix's main bundle warns "Remix has moved ... WILL NOT BE UPDATED" on any
  // host but its own. This host serves the current Remix, fetched from
  // app.remix.live, so it is added to the hosts that warning leaves alone.
  if (upstream.ok && MAIN_BUNDLE.test(url.pathname) && request.method !== "HEAD") {
    const code = await upstream.text();
    headers.delete("content-length");
    return new Response(patchRemixBundle(code, config.host), {
      status: upstream.status,
      headers,
    });
  }
  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers,
  });
}

const MAIN_BUNDLE = /^\/main\.[0-9a-f]{8,}\.js$/;
const HOST_CHECK = 'window.location.hostname!=="app.remix.live"';

/** Remix's bundle with this host treated as one of Remix's own. Unchanged
 *  when the check is not there (a Remix release that dropped it). */
export function patchRemixBundle(code: string, host: string): string {
  const name = host.split(":")[0].replace(/[^a-z0-9.-]/gi, "");
  return code.split(HOST_CHECK).join(`${HOST_CHECK}&&window.location.hostname!=="${name}"`);
}
