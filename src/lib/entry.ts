import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";

// The console greets a browser with the tutorials once. A cookie remembers it
// (sent with the request, so the server can send a returning browser straight
// to the Overview before anything renders). It holds nothing but "1".

export const WELCOMED_COOKIE = "ds_welcomed";

/** Whether this browser has seen the tutorials before. On the server this
 *  reads the request's cookie; in the browser, document.cookie. */
export const welcomedBefore = createIsomorphicFn()
  .server(() => hasWelcomed(getRequestHeader("cookie") ?? ""))
  .client(() => hasWelcomed(document.cookie));

export function hasWelcomed(cookieHeader: string): boolean {
  return cookieHeader.split(";").some((part) => part.trim() === `${WELCOMED_COOKIE}=1`);
}

/** Remember, for a year, that this browser has been welcomed. */
export function markWelcomed(): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${WELCOMED_COOKIE}=1; Max-Age=31536000; Path=/; SameSite=Lax${secure}`;
}
