import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  createRootRouteWithContext,
  redirect,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { AppShell } from "@/components/layout/AppShell";
import { Web3Provider } from "@/components/web3/Web3Provider";
import { Toaster } from "@/components/ui/sonner";
import { SplashScreen } from "@/components/pwa/SplashScreen";
import { useTheme } from "@/lib/theme";
import { crossHostTarget } from "@/lib/site-hosts";
import { currentHost } from "@/lib/current-host";
import { usePrivyUi } from "@/components/account/privy-loader";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center font-mono">
        <h1 className="text-7xl font-bold text-primary">404</h1>
        <p className="mt-4 text-muted-foreground">Route not found in DevStation.</p>
        <a href="/" className="mt-6 inline-block text-primary hover:underline">
          {"> return to DevStation Agent"}
        </a>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center font-mono">
        <h1 className="text-xl font-bold text-danger">[DevStation] runtime error</h1>
        <p className="mt-2 text-sm text-muted-foreground">{error.message}</p>
        <button
          onClick={() => {
            router.invalidate();
            reset();
          }}
          className="mt-6 rounded bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
        >
          Retry
        </button>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: "DevStation: The AI Developer OS for QIE and Web3" },
      // PWA: installable as an app ("Add to Home Screen").
      { name: "theme-color", content: "#0a0e13" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "apple-mobile-web-app-title", content: "DevStation" },
      { name: "application-name", content: "DevStation" },
      {
        name: "description",
        content:
          "The AI Developer OS for QIE and Web3. Describe what you want built and DevStation writes, tests, deploys and verifies the contracts, then generates the app.",
      },
      { property: "og:title", content: "DevStation: The AI Developer OS for QIE and Web3" },
      {
        property: "og:description",
        content:
          "The AI Developer OS for QIE and Web3. Describe what you want built and DevStation writes, tests, deploys and verifies the contracts, then generates the app.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "twitter:title", content: "DevStation: The AI Developer OS for QIE and Web3" },
      {
        name: "twitter:description",
        content:
          "The AI Developer OS for QIE and Web3. Describe what you want built and DevStation writes, tests, deploys and verifies the contracts, then generates the app.",
      },
      {
        property: "og:image",
        content:
          "https://storage.googleapis.com/gpt-engineer-file-uploads/attachments/og-images/ecdf74d6-e099-4fd5-81aa-f3d3e6c333fe",
      },
      {
        name: "twitter:image",
        content:
          "https://storage.googleapis.com/gpt-engineer-file-uploads/attachments/og-images/ecdf74d6-e099-4fd5-81aa-f3d3e6c333fe",
      },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
      { rel: "icon", type: "image/png", sizes: "192x192", href: "/icon-192.png" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600;700&display=swap",
      },
    ],
  }),
  // A page asked for on the wrong hostname goes to the one that serves it:
  // devstation.online/overview to the console, a docs page on the console to
  // docs.devstation.online. Does nothing without a root domain configured.
  beforeLoad: ({ location, preload }) => {
    // Hovering a link preloads its route; only a real navigation may leave.
    if (preload) return;
    const target = crossHostTarget(currentHost(), location.pathname, location.searchStr);
    if (!target) return;
    if (typeof window !== "undefined") {
      window.location.replace(target);
      return;
    }
    throw redirect({ href: target, statusCode: 308 });
  },
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <head>
        {/* Apply the persisted theme before paint to avoid a flash of dark. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{if(localStorage.getItem('devstation-theme')==='light'){document.documentElement.classList.add('light');document.documentElement.classList.remove('dark')}}catch(e){}",
          }}
        />
        <HeadContent />
      </head>
      <body className="bg-background text-foreground">
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const hydrateTheme = useTheme((s) => s.hydrate);
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  const isLanding = pathname === "/";
  // The docs are their own site, with their own header and navigation, rather
  // than a page inside the console's sidebar.
  const isDocs = pathname === "/docs" || pathname.startsWith("/docs/");
  const privyAppId = import.meta.env.VITE_PRIVY_APP_ID as string | undefined;
  const PrivyConsole = usePrivyUi(Boolean(privyAppId) && !isLanding && !isDocs)?.PrivyConsole;

  // Re-apply the persisted theme on mount (covers client navigation / hydration).
  useEffect(() => {
    hydrateTheme();
  }, [hydrateTheme]);

  // Register the service worker so the app is installable ("Add to Home Screen").
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const register = () =>
      navigator.serviceWorker.register("/sw.js").catch(() => {
        /* SW registration is best-effort; the app works fine without it */
      });
    if (document.readyState === "complete") register();
    else {
      window.addEventListener("load", register, { once: true });
    }
  }, []);

  const page = isLanding || isDocs ? <Outlet /> : <AppShell><Outlet /></AppShell>;
  return (
    <QueryClientProvider client={queryClient}>
      <Web3Provider>
        {privyAppId && !isLanding && !isDocs
          ? PrivyConsole
            ? <PrivyConsole appId={privyAppId}>{page}</PrivyConsole>
            : <div role="status" className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">Preparing your workspace…</div>
          : page}
        <Toaster />
        <SplashScreen />
      </Web3Provider>
    </QueryClientProvider>
  );
}
