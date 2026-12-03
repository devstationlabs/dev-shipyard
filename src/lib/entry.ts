import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestHeader, getRequestUrl } from "@tanstack/react-start/server";

// The console greets a browser with the tutorials once. A cookie remembers it
// (sent with the request, so the server can send a returning browser straight
// to the Overview before anything renders). It holds nothing but "1".

export const WELCOMED_COOKIE = "ds_welcomed";

/** Whether a cookie header says this browser has seen the tutorials before. */
export function hasWelcomed(cookieHeader: string): boolean {
  return cookieHeader.split(";").some((part) => part.trim() === `${WELCOMED_COOKIE}=1`);
}

/**
 * Whether a page load of the tutorials should go to the Overview instead: only
 * when the browser asked for the console's front door ("/", which the console
 * host serves as /learn) and has been welcomed before. A link to /learn itself,
 * from the docs, an email or a bookmark, always opens the tutorials.
 */
export function skipsTutorials(requestPath: string, cookieHeader: string): boolean {
  return requestPath === "/" && hasWelcomed(cookieHeader);
}

/** skipsTutorials for this request; never in the browser, where navigating
 *  to Learn is always on purpose. */
export const returningToConsoleRoot = createIsomorphicFn()
  .server(() => skipsTutorials(getRequestUrl().pathname, getRequestHeader("cookie") ?? ""))
  .client(() => false);

/** Remember, for a year, that this browser has been welcomed. */
export function markWelcomed(): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${WELCOMED_COOKIE}=1; Max-Age=31536000; Path=/; SameSite=Lax${secure}`;
}
