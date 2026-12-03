import { ReactNode, useEffect } from "react";
import { useRouterState } from "@tanstack/react-router";
import { PanelLeft, PanelLeftOpen } from "lucide-react";
import { Sidebar } from "./Sidebar";
import { useAnimateAfterMount } from "@/hooks/useAnimateAfterMount";
import { WrongNetworkBanner } from "./WrongNetworkBanner";
import { useProjects } from "@/lib/data/projects";
import { useUi } from "@/lib/ui-state";
import { Logo } from "@/components/shared/Logo";
import { cn } from "@/lib/utils";

export function AppShell({ children }: { children: ReactNode }) {
  // Hydrate persisted deployments once on the client.
  const hydrate = useProjects((s) => s.hydrate);
  const openMobileNav = useUi((s) => s.openMobileNav);
  const toggleSidebar = useUi((s) => s.toggleSidebar);
  const collapsed = useUi((s) => s.sidebarCollapsed);
  const hydrateUi = useUi((s) => s.hydrate);
  // The Coding Agent has its own top bar on a phone; its menu opens this
  // console's menu (AppDrawer), so the console's bar would only take room.
  const pathname = useRouterState({ select: (r) => r.location.pathname });
  const agentHome = pathname === "/agent" || pathname === "/agent/";
  useEffect(() => {
    hydrate();
    // The rail's open or closed state, as last left in this browser.
    hydrateUi();
  }, [hydrate, hydrateUi]);
  const animate = useAnimateAfterMount();

  return (
    <div className="flex min-h-screen w-full bg-background text-foreground">
      <Sidebar />
      <div
        className={cn(
          "console-main flex min-w-0 flex-1 flex-col",
          animate && "transition-[padding] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]",
          // Closed, the rail leaves a narrow gutter that holds its toggle.
          collapsed ? "md:pl-12" : "md:pl-[var(--sidebar-w,16.5rem)]",
        )}
      >
        {/* Mobile top bar: the toggle opens the drawer */}
        <header
          className={cn(
            "flex items-center gap-3 border-b border-border bg-surface px-4 py-2.5 md:hidden",
            agentHome && "hidden",
          )}
        >
          <button
            onClick={openMobileNav}
            className="rounded p-1 text-muted-foreground hover:text-foreground"
            aria-label="Open menu"
          >
            <PanelLeftOpen className="h-5 w-5" />
          </button>
          <Logo compact />
        </header>

        {/* Desktop, rail closed: the toggle stays where it was, top-left. */}
        <button
          onClick={toggleSidebar}
          tabIndex={collapsed ? 0 : -1}
          aria-hidden={!collapsed || undefined}
          className={cn(
            "console-rail-open fixed left-2.5 top-3 z-50 hidden h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground md:flex",
            animate && "transition-opacity duration-200",
            collapsed ? "opacity-100 delay-150" : "pointer-events-none opacity-0",
          )}
          aria-label="Open sidebar"
          title="Open sidebar"
        >
          <PanelLeft className="h-[18px] w-[18px]" />
        </button>

        <WrongNetworkBanner />
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
