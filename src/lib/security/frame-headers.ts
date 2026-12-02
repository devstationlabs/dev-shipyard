// Who may put a DevStation page in a frame.
//
// netlify.toml sets frame-ancestors 'none' and X-Frame-Options: DENY, but
// Netlify applies those rules to static files only: pages the server renders
// went out without them, so the clickjacking protection never reached the
// pages that ask for wallet signatures. server.ts now adds them to every page
// it renders, through this.
//
// One exception: the QIE plugin for Remix (/remix-plugin) exists to be framed
// by Remix, so Remix's own sites, and only they, may frame it.

import { remixIdeConfig } from "@/lib/remix-ide/config";

export const REMIX_PLUGIN_PATH = "/remix-plugin";

/** Remix IDE's official hosts. */
export const REMIX_ORIGINS = [
  // remix.ethereum.org now redirects here.
  "https://app.remix.live",
  "https://remix.ethereum.org",
  "https://remix-alpha.ethereum.org",
  "https://remix-beta.ethereum.org",
  "https://remix.live",
] as const;

export function frameHeaders(
  pathname: string,
  ownRemix: string | null | undefined = remixIdeConfig()?.origin,
): Record<string, string> {
  if (pathname === REMIX_PLUGIN_PATH || pathname.startsWith(`${REMIX_PLUGIN_PATH}/`)) {
    // No X-Frame-Options: it cannot name an allowed origin, and browsers that
    // honour frame-ancestors ignore it anyway.
    // 'self': the Remix IDE page inside DevStation embeds Remix, which embeds
    // this page, and frame-ancestors checks every ancestor up to the top.
    // DevStation's own Remix host (ide.devstation.online) is a Remix ancestor
    // too when the plugin is loaded in the Remix inside DevStation.
    const ancestors = [...REMIX_ORIGINS, ...(ownRemix ? [ownRemix] : [])];
    return { "content-security-policy": `frame-ancestors 'self' ${ancestors.join(" ")}` };
  }
  return { "content-security-policy": "frame-ancestors 'none'", "x-frame-options": "DENY" };
}

/** Where browsers send Content-Security-Policy violation reports. */
export const CSP_REPORT_PATH = "/api/csp-report";

/**
 * The full script/connect policy, sent REPORT-ONLY for now: browsers report
 * what it would block (to CSP_REPORT_PATH) and block nothing. Wallet SDKs,
 * solc (importScripts from binaries.soliditylang.org into a blob worker),
 * Monaco and WebAssembly all need room, and a guessed policy that silently
 * broke wallet connect in production would be worse than none. Once the
 * reports are quiet, move it to the enforced header.
 *
 * 'unsafe-inline' stays in script-src because the theme script in __root.tsx
 * and TanStack's hydration data are inline; nonces are the follow-up.
 */
export const REPORT_ONLY_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: https://binaries.soliditylang.org https://esm.sh https://cdn.jsdelivr.net",
  "worker-src 'self' blob:",
  "connect-src 'self' https: wss:",
  "img-src 'self' data: blob: https:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "frame-src 'self' https: blob: data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  `report-uri ${CSP_REPORT_PATH}`,
].join("; ");

/** Headers every rendered page gets, whatever its frame policy. */
export const PAGE_SECURITY_HEADERS: Record<string, string> = {
  "referrer-policy": "strict-origin-when-cross-origin",
  // No page here uses a camera, microphone, geolocation or payment handler.
  "permissions-policy":
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  "x-content-type-options": "nosniff",
  "content-security-policy-report-only": REPORT_ONLY_CSP,
};

/** The response with the frame and security headers for its page; only HTML
 *  is touched. A header a route set itself is kept. */
export function withFrameHeaders(response: Response, pathname: string): Response {
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("text/html")) return response;
  const headers = new Headers(response.headers);
  // A route that set its own frame policy keeps it.
  if (!headers.has("content-security-policy")) {
    for (const [k, v] of Object.entries(frameHeaders(pathname))) headers.set(k, v);
  }
  for (const [k, v] of Object.entries(PAGE_SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
