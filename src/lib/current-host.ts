import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequest, getRequestHeader } from "@tanstack/react-start/server";

/** The hostname this page is being served on: the request's Host on the
 *  server, the address bar in the browser. Never X-Forwarded-Host: any
 *  client can send it, and the page it names decides where a visitor is
 *  redirected (see serve.server.ts for the same rule on published apps). */
export const currentHost = createIsomorphicFn()
  .server(() => getRequestHeader("host") || new URL(getRequest().url).host)
  .client(() => window.location.host);
