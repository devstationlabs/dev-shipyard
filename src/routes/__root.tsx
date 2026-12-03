import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  createRootRouteWithContext,
  redirect,
  useRouter,
  useRouterState,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { AppShell } from "@/components/layout/AppShell";
import { WaitlistGate } from "@/components/access/WaitlistGate";
import { CookieBanner } from "@/components/consent/CookieBanner";
import { Web3Provider } from "@/components/web3/Web3Provider";
import { Toaster } from "@/components/ui/sonner";
import { SplashScreen } from "@/components/pwa/SplashScreen";
import { useTheme } from "@/lib/theme";
import { crossHostTarget } from "@/lib/site-hosts";
import { currentHost } from "@/lib/current-host";
import { installChunkReload } from "@/lib/chunk-reload";
import { PUBLIC_SITE_URL } from "@/lib/site-hosts";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center font-mono">
        <h1 className="text-7xl font-bold text-primary">404</h1>
        <p className="mt-4 text-muted-foreground">Route not found in DevStation.</p>
        <a href="/" className="mt-6 inline-block text-primary hover:underline">
          {"> return to overview"}
        </a>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center font-mono">
        <h1 className="text-xl font-bold text-danger">[DevStation] runtime error</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {error instanceof Error ? error.message : String(error)}
        </p>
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
      { name: "theme-color", content: "#191919" },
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
        content: `${PUBLIC_SITE_URL}/og-image.png`,
      },
      {
        name: "twitter:image",
        content: `${PUBLIC_SITE_URL}/og-image.png`,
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
        href: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600;700&family=Albert+Sans:wght@400;500;600;700&family=DM+Mono:wght@400;500&family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500&display=swap",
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
  // This request's script nonce (server.ts), so the theme script below is one
  // the Content-Security-Policy names. TanStack's own scripts carry it too.
  const nonce = useRouter().options.ssr?.nonce;
  return (
    // suppressHydrationWarning: the inline script below switches the class to
    // the saved theme before React hydrates, on purpose.
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        {/* Apply the persisted theme before paint to avoid a flash of dark.
            suppressHydrationWarning: browsers hide a nonce from the DOM, so
            the attribute reads empty on hydration by design. */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html:
              "try{if(localStorage.getItem('devstation-theme')==='light'){document.documentElement.classList.add('light');document.documentElement.classList.remove('dark')}}catch(e){}" +
              "try{var w=Number(localStorage.getItem('devstation-sidebar-w'));if(w>=200&&w<=420)document.documentElement.style.setProperty('--sidebar-w',w+'px')}catch(e){}" +
              "try{if(localStorage.getItem('devstation-sidebar-collapsed')==='1')document.documentElement.dataset.rail='closed'}catch(e){}",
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
  // The QIE plugin for Remix runs in Remix's side panel: no console chrome.
  const isRemixPlugin = pathname === "/remix-plugin";
  // DevStation Hackathons is its own app (hackathon.devstation.online), with
  // its own header, accounts and navigation.
  const isHackathonApp = pathname === "/hackathons" || pathname.startsWith("/hackathons/");
  // The Coding Agent (/agent): inside the console, with its own waitlist and
  // its own storage consent (lib/consent.ts covers only the agent's keys).
  const isAgent = pathname === "/agent" || pathname.startsWith("/agent/");
  // Its look (styles.css, html.agent-app) on <html>, so portals have it too.
  useEffect(() => {
    document.documentElement.classList.toggle("agent-app", isAgent);
  }, [isAgent]);

  // A page transition cut short by the next navigation rejects with an
  // AbortError ("Transition was skipped"). That is expected, not a failure.
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => {
      const r = e.reason as { name?: string; message?: string } | undefined;
      if (r?.name === "AbortError" && /transition/i.test(r.message ?? "")) e.preventDefault();
    };
    window.addEventListener("unhandledrejection", onRejection);
    return () => window.removeEventListener("unhandledrejection", onRejection);
  }, []);

  // Re-apply the persisted theme on mount (covers client navigation / hydration).
  useEffect(() => {
    hydrateTheme();
  }, [hydrateTheme]);

  // A chunk of a build that a deploy replaced: reload once onto the new one.
  useEffect(() => installChunkReload(), []);

  // Register the service worker so the app is installable ("Add to Home Screen").
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const register = () =>
      // ?v= names this build's asset cache (see public/sw.js).
      navigator.serviceWorker
        .register(`/sw.js?v=${encodeURIComponent(__DEVSTATION_BUILD__)}`)
        .catch(() => {
          /* SW registration is best-effort; the app works fine without it */
        });
    if (document.readyState === "complete") register();
    else {
      window.addEventListener("load", register, { once: true });
    }
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <NavProgress />
      <Web3Provider>
        {isLanding || isDocs || isRemixPlugin || isHackathonApp || isAgent ? (
          <Outlet />
        ) : (
          <AppShell>
            <Outlet />
          </AppShell>
        )}
        {isAgent && (
          <>
            <WaitlistGate />
            <CookieBanner />
          </>
        )}
        <Toaster />
        {!isRemixPlugin && <SplashScreen />}
      </Web3Provider>
    </QueryClientProvider>
  );
}

/** A thin bar across the top while a page is loading, so a click always
 *  shows it was heard. Appears only after a short delay: instant navigations
 *  show nothing. */
function NavProgress() {
  const loading = useRouterState({ select: (s) => s.status === "pending" });
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!loading) {
      setShow(false);
      return;
    }
    const t = setTimeout(() => setShow(true), 120);
    return () => clearTimeout(t);
  }, [loading]);
  if (!show) return null;
  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-0 z-[200] h-0.5 overflow-hidden"
      role="progressbar"
      aria-label="Loading page"
    >
      <div
        className="h-full w-full bg-primary shadow-[0_0_8px_var(--color-primary)]"
        style={{ animation: "nav-progress 2.5s cubic-bezier(0.2, 0.8, 0.2, 1) forwards" }}
      />
    </div>
  );
}
