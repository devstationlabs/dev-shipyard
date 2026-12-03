import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { getGlobalStartContext } from "@tanstack/react-start";
import { routeTree } from "./routeTree.gen";
import { hostKind, toInternalPath, toPublicPath } from "@/lib/site-hosts";

/** The script nonce server.ts made for this request. On the server only: in
 *  the browser, TanStack reads it back from the page (meta csp-nonce). */
function requestNonce(): string | undefined {
  if (typeof window !== "undefined") return undefined;
  try {
    const nonce = (getGlobalStartContext() as { nonce?: unknown } | undefined)?.nonce;
    return typeof nonce === "string" ? nonce : undefined;
  } catch {
    return undefined;
  }
}

export const getRouter = () => {
  const queryClient = new QueryClient();

  const nonce = requestNonce();
  const router = createRouter({
    routeTree,
    ...(nonce ? { ssr: { nonce } } : {}),
    context: { queryClient },
    scrollRestoration: true,
    defaultPreloadStaleTime: 0,
    // Pages start loading when a link is hovered or touched, so a click lands
    // on a page that is usually already there.
    defaultPreload: "intent",
    defaultPreloadDelay: 40,
    // Pages cross-fade instead of cutting (browsers with view transitions;
    // others navigate as before). See the view-transition styles.
    defaultViewTransition: true,
    // docs.devstation.online/cli is the /docs/cli route, and
    // console.devstation.online/ is the tutorials workspace. See lib/site-hosts.ts.
    rewrite: {
      input: ({ url }) => {
        const next = toInternalPath(hostKind(url.host), url.pathname);
        if (next === url.pathname) return undefined;
        const copy = new URL(url.href);
        copy.pathname = next;
        return copy;
      },
      output: ({ url }) => {
        const next = toPublicPath(hostKind(url.host), url.pathname);
        if (next === url.pathname) return undefined;
        const copy = new URL(url.href);
        copy.pathname = next;
        return copy;
      },
    },
  });

  return router;
};
