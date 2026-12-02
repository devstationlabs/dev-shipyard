import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { hostKind, toInternalPath, toPublicPath } from "@/lib/site-hosts";

export const getRouter = () => {
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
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
