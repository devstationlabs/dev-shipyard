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

/** The response with the frame headers for its page; only HTML is touched. */
export function withFrameHeaders(response: Response, pathname: string): Response {
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("text/html")) return response;
  const headers = new Headers(response.headers);
  // A route that set its own policy keeps it.
  if (headers.has("content-security-policy")) return response;
  for (const [k, v] of Object.entries(frameHeaders(pathname))) headers.set(k, v);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
