import { Link, useRouterState } from "@tanstack/react-router";
import { BookOpen, Compass, FolderOpen, LayoutGrid, Moon, Rocket, Sun, X } from "lucide-react";
import { Logo } from "@/components/shared/Logo";
import { useUi } from "@/lib/ui-state";
import { useTheme } from "@/lib/theme";
import { docsHref } from "@/lib/site-hosts";

const LINKS = [
  { to: "/overview", label: "Home", icon: LayoutGrid },
  { to: "/projects", label: "Projects", icon: FolderOpen },
  { to: "/launchkit/marketplace", label: "Templates", icon: Compass },
  { to: "/launchkit/projects", label: "Deployments", icon: Rocket },
  { to: "/explorer", label: "Explore", icon: Compass },
] as const;

function SidebarContent({ close }: { close?: () => void }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const toggle = useTheme((s) => s.toggle);
  const theme = useTheme((s) => s.theme);
  return <>
    <div className="flex items-center justify-between border-b border-border px-5 py-5">
      <Logo />
      {close && <button onClick={close} aria-label="Close menu" className="text-muted-foreground"><X className="h-5 w-5" /></button>}
    </div>
    <nav aria-label="Main navigation" className="flex-1 space-y-1 px-3 py-5">
      {LINKS.map(({ to, label, icon: Icon }) =>
        <Link key={to} to={to} onClick={close} className={`flex items-center gap-3 rounded-sm px-3 py-2.5 text-sm transition-colors ${path === to || (to === "/projects" && path.startsWith("/projects/")) ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-surface-2 hover:text-foreground"}`}>
          <Icon className="h-4 w-4" aria-hidden="true" />{label}
        </Link>)}
      <a href={docsHref("/docs")} onClick={close} className="flex items-center gap-3 rounded-sm px-3 py-2.5 text-sm text-muted-foreground hover:bg-surface-2 hover:text-foreground">
        <BookOpen className="h-4 w-4" aria-hidden="true" />Docs
      </a>
    </nav>
    <div className="border-t border-border px-5 py-4">
      <Link to="/settings" onClick={close} className="text-sm text-muted-foreground hover:text-foreground">Account & settings</Link>
      <button onClick={toggle} className="mt-4 flex items-center gap-2 text-xs text-meta hover:text-foreground" aria-label="Toggle theme">
        {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        {theme === "dark" ? "Light appearance" : "Dark appearance"}
      </button>
    </div>
  </>;
}

export function Sidebar() {
  const { mobileNavOpen, closeMobileNav, sidebarCollapsed } = useUi();
  return <>
    {!sidebarCollapsed && <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-border bg-surface md:flex"><SidebarContent /></aside>}
    {mobileNavOpen && <div className="fixed inset-0 z-50 flex md:hidden">
      <div className="flex w-72 max-w-[85%] flex-col border-r border-border bg-surface"><SidebarContent close={closeMobileNav} /></div>
      <button className="flex-1 bg-background/70" aria-label="Close menu overlay" onClick={closeMobileNav} />
    </div>}
  </>;
}
