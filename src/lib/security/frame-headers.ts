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

/**
 * Enforced on every page alongside its frame-ancestors. None of these touch
 * scripts, so none can break a wallet SDK or the compiler: no page embeds a
 * plugin (<object>/<embed>), sets a <base>, or posts a form to another origin
 * (GitHub sign-in is a link, not a form).
 *  - object-src 'none': no Flash/PDF-plugin route to script.
 *  - base-uri 'self': an injected <base> cannot re-point every relative script.
 *  - form-action 'self': an injected form cannot post what was typed elsewhere.
 */
export const ENFORCED_PAGE_DIRECTIVES = "object-src 'none'; base-uri 'self'; form-action 'self'";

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
    return {
      "content-security-policy": `frame-ancestors 'self' ${ancestors.join(" ")}; ${ENFORCED_PAGE_DIRECTIVES}`,
    };
  }
  return {
    "content-security-policy": `frame-ancestors 'none'; ${ENFORCED_PAGE_DIRECTIVES}`,
    "x-frame-options": "DENY",
  };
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
 * Rendered pages get this with a per-request nonce and 'strict-dynamic' in
 * script-src (pageReportOnlyCsp). Measured in Chrome against a production
 * build, that policy would still block two things, which is why it is not
 * enforced yet:
 *  - plugin panels and the app preview are srcdoc iframes, which inherit this
 *    page's policy, and their inline scripts carry no nonce;
 *  - zod 4 probes for eval support with `new Function("")` on load. It falls
 *    back when refused, so that one is noise, not breakage.
 * This static form (no nonce) is what netlify.toml sends with static files.
 */
export const REPORT_ONLY_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: https://binaries.soliditylang.org https://esm.sh https://cdn.jsdelivr.net",
  "worker-src 'self' blob:",
  "connect-src 'self' https: wss:",
  "img-src 'self' data: blob: https:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net",
  "font-src 'self' data: https://fonts.gstatic.com",
  "frame-src 'self' https: blob: data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  `report-uri ${CSP_REPORT_PATH}`,
].join("; ");

/** A fresh script nonce: 128 random bits, base64. server.ts makes one per
 *  request; TanStack puts it on every script it renders (router.tsx). */
export function scriptNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/**
 * REPORT_ONLY_CSP for a rendered page that has a nonce: script-src names the
 * nonce and 'strict-dynamic', so only scripts the server rendered (and what
 * they load) would run, not an injected inline one. Browsers that understand
 * nonces ignore 'unsafe-inline' and the host list beside them; those stay for
 * the ones that do not.
 */
export function pageReportOnlyCsp(nonce: string): string {
  return REPORT_ONLY_CSP.replace(
    "script-src 'self' 'unsafe-inline'",
    `script-src 'nonce-${nonce}' 'strict-dynamic' 'self' 'unsafe-inline'`,
  );
}

/** Headers every rendered page gets, whatever its frame policy. */
export const PAGE_SECURITY_HEADERS: Record<string, string> = {
  "referrer-policy": "strict-origin-when-cross-origin",
  // No page here uses a camera, microphone, geolocation or payment handler.
  "permissions-policy":
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  "x-content-type-options": "nosniff",
  "content-security-policy-report-only": REPORT_ONLY_CSP,
  // HTTPS only, for a year, on every subdomain too: published apps live at
  // <name>.devstation.online and all of them are served over HTTPS by the
  // same site. No "preload": that is a one-way submission for the owner to
  // decide (docs/OWNER_ACTIONS.md).
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  // A page opened by another site cannot keep a handle on this window (and
  // read its location or navigate it). "allow-popups" keeps the opener link
  // for popups this page opens itself: Coinbase Wallet and WalletConnect's
  // sign-in windows report back through window.opener. Iframes (the Remix
  // bridge, plugin frames, previews) are not affected by COOP at all.
  "cross-origin-opener-policy": "same-origin-allow-popups",
};

/** The response with the frame and security headers for its page; only HTML
 *  is touched. A header a route set itself is kept. `nonce` is the one this
 *  request's scripts were rendered with. */
export function withFrameHeaders(response: Response, pathname: string, nonce?: string): Response {
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("text/html")) return response;
  const headers = new Headers(response.headers);
  // A route that set its own frame policy keeps it.
  if (!headers.has("content-security-policy")) {
    for (const [k, v] of Object.entries(frameHeaders(pathname))) headers.set(k, v);
  }
  const page = nonce
    ? { ...PAGE_SECURITY_HEADERS, "content-security-policy-report-only": pageReportOnlyCsp(nonce) }
    : PAGE_SECURITY_HEADERS;
  for (const [k, v] of Object.entries(page)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
