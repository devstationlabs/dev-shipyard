import { Link, useRouterState } from "@tanstack/react-router";
import { ResizeHandle, useResizable } from "./ResizeHandle";
import {
  ArrowLeftRight,
  Bot,
  Coins,
  Flag,
  FolderKanban,
  GraduationCap,
  BookOpen,
  Code2,
  Compass,
  Home,
  LayoutDashboard,
  Store,
  Trophy,
  Moon,
  PanelLeftClose,
  Rocket,
  Puzzle,
  Braces,
  Activity,
  Star,
  Search,
  Settings,
  Sparkles,
  Sun,
  Tags,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { WalletPanel } from "@/components/web3/WalletPanel";

import { NetworkSelector } from "@/components/web3/NetworkSelector";
import { Logo } from "@/components/shared/Logo";
import { useUi } from "@/lib/ui-state";
import { useTheme } from "@/lib/theme";
import { isComingSoon } from "@/lib/coming-soon";
import { CODING_AGENT_URL, hackathonHref, docsHref } from "@/lib/site-hosts";
import { useConsoleMode } from "@/lib/console-mode";
import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";

/** DevStation Hackathons is its own app: hackathon.<root> in production. */
const HACKATHON_URL = hackathonHref();

const NAV = [
  { to: "/overview", label: "Overview", icon: Home, exact: true },
  { to: "/explorer", label: "Explorer", icon: Compass },
  { to: "/activity", label: "Dashboard", icon: LayoutDashboard },
  { to: "/leaderboard", label: "Leaderboard", icon: Trophy },
  { to: "/showcase", label: "Showcase", icon: Star },
  { to: HACKATHON_URL, label: "Hackathons", icon: Flag },
  {
    section: "LaunchKit",
    items: [
      { to: "/launchkit/marketplace", label: "Marketplace", icon: Store },
      { to: "/launchkit/editor", label: "Contract Editor", icon: Code2 },
      { to: "/launchkit/remix", label: "Remix IDE", icon: Braces },
      { to: "/launchkit/ai", label: "Code with AI", icon: Sparkles },
      { to: "/learn", label: "Tutorials", icon: GraduationCap },
      { to: "/launchkit/deploy", label: "Deploy", icon: Rocket },
      { to: "/launchkit/plugins", label: "QIE Apps", icon: Puzzle },
      // Its own site: the link leaves the console.
      { to: CODING_AGENT_URL, label: "Coding Agent", icon: Bot },
      // My Apps and Projects are reached from the dashboard, not from here.
      // They are personal views of your own work rather than tools, so they
      // belong behind the dashboard that summarises them.
    ],
  },
  {
    section: "Routebook",
    items: [
      { to: "/routebook", label: "Inspect Tx", icon: Search },
      { to: "/routebook/labels", label: "Label Registry", icon: Tags },
    ],
  },
  {
    section: "General",
    items: [
      { to: "/settings", label: "Settings", icon: Settings },
      { to: "/status", label: "Status", icon: Activity },
      { to: "/docs", label: "Docs", icon: BookOpen },
    ],
  },
];

// The guided sidebar: four places, for someone who has just arrived. The full
// console (NAV above) is one click away and remembered (lib/console-mode.ts).
const GUIDED = [
  { to: "/learn", label: "Learn", icon: GraduationCap },
  { to: "/start", label: "Start", icon: Sparkles },
  { to: "/launchkit/deploy", label: "Build", icon: Rocket },
  { to: "/launchkit/remix", label: "Remix IDE", icon: Braces },
  { to: "/activity", label: "My projects", icon: FolderKanban },
  { to: "/launchkit/marketplace/sell", label: "Earn", icon: Coins },
  { to: HACKATHON_URL, label: "Hackathons", icon: Flag },
  { to: "/docs", label: "Docs", icon: BookOpen },
];

// The sidebar content, shared by the desktop fixed rail and the mobile drawer.
function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const toggleSidebar = useUi((s) => s.toggleSidebar);
  const path = useRouterState({ select: (r) => r.location.pathname });
  const isActive = (to: string, exact?: boolean) =>
    exact ? path === to : path === to || path.startsWith(to + "/");
  const { mode, hydrated, hydrate, setMode } = useConsoleMode();
  const navigate = useNavigate();
  useEffect(() => hydrate(), [hydrate]);

  return (
    <>
      <div className="flex items-center justify-between border-b border-border px-4 py-4">
        <Logo />
        {/* Desktop: collapse the rail. Mobile: close the drawer. */}
        <button
          onClick={onNavigate ?? toggleSidebar}
          className="rounded p-1 text-meta hover:text-foreground"
          aria-label={onNavigate ? "Close menu" : "Collapse sidebar"}
          title={onNavigate ? "Close menu" : "Collapse sidebar"}
        >
          {onNavigate ? <X className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
        </button>
      </div>

      <div className="border-b border-border px-4 py-3">
        <WalletPanel />
      </div>

      <nav className="flex-1 overflow-y-auto px-2 py-3">
        {/* Nothing until the saved mode is read: showing one set of links and
            swapping to the other a moment later is worse than a blank beat. */}
        {hydrated && mode === "guided" && (
          <>
            {GUIDED.map((item) => (
              <SidebarLink
                key={item.to}
                to={item.to}
                label={item.label}
                icon={item.icon}
                active={isActive(item.to)}
                onClick={onNavigate}
              />
            ))}
            <ModeSwitch
              label="Full console"
              hint="Explorer, Routebook, marketplace and every tool"
              onClick={() => {
                setMode("full");
                onNavigate?.();
                void navigate({ to: "/overview" });
              }}
            />
          </>
        )}
        {hydrated &&
          mode === "full" &&
          NAV.map((entry) => {
            if ("section" in entry && entry.section && entry.items) {
              return (
                <div key={entry.section} className="mt-3 first:mt-0">
                  <div className="px-2 pb-1 font-mono text-[10.5px] uppercase tracking-wider text-meta">
                    {entry.section}
                  </div>
                  {entry.items.map((item) => (
                    <SidebarLink
                      key={item.to}
                      to={item.to}
                      label={item.label}
                      icon={item.icon}
                      active={isActive(item.to)}
                      onClick={onNavigate}
                    />
                  ))}
                </div>
              );
            }
            if (!("to" in entry) || !entry.to) return null;
            return (
              <SidebarLink
                key={entry.to}
                to={entry.to}
                label={entry.label!}
                icon={entry.icon!}
                active={isActive(entry.to, entry.exact)}
                onClick={onNavigate}
              />
            );
          })}
        {hydrated && mode === "full" && (
          <ModeSwitch
            label="Guided view"
            hint="Tutorials first, and a shorter menu"
            onClick={() => {
              setMode("guided");
              onNavigate?.();
              void navigate({ to: "/learn" });
            }}
          />
        )}
      </nav>

      <div className="border-t border-border px-4 py-3">
        <div className="mb-1 font-mono text-[10.5px] uppercase tracking-wider text-meta">
          Network
        </div>
        <NetworkSelector />
        <div className="mt-2 flex items-center justify-between">
          <span className="font-mono text-[10.5px] text-meta">DevStation v1.0</span>
          <ThemeButton />
        </div>
      </div>
    </>
  );
}

export const SIDEBAR_WIDTH_KEY = "devstation-sidebar-w";

export function Sidebar() {
  const { mobileNavOpen, closeMobileNav, sidebarCollapsed } = useUi();
  const width = useResizable(SIDEBAR_WIDTH_KEY, 240, 200, 420);
  // The page beside the rail pads by the same width (AppShell).
  useEffect(() => {
    document.documentElement.style.setProperty("--sidebar-w", `${width.size}px`);
  }, [width.size]);

  return (
    <>
      {/* Desktop fixed rail: hidden when collapsed */}
      {!sidebarCollapsed && (
        <aside className="fixed inset-y-0 left-0 z-40 hidden w-[var(--sidebar-w,15rem)] flex-col border-r border-border bg-surface duration-200 animate-in slide-in-from-left-4 fade-in md:flex">
          <SidebarContent />
          <ResizeHandle
            axis="x"
            label="Resize the sidebar"
            size={width.size}
            onSize={width.set}
            onReset={width.reset}
            min={width.min}
            max={width.max}
            className="absolute inset-y-0 right-0 md:block"
          />
        </aside>
      )}

      {/* Mobile drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="flex w-72 max-w-[85%] flex-col border-r border-border bg-surface shadow-2xl duration-300 ease-out animate-in slide-in-from-left">
            <SidebarContent onNavigate={closeMobileNav} />
          </div>
          <button
            className="flex-1 bg-background/60 backdrop-blur-sm duration-300 animate-in fade-in"
            onClick={closeMobileNav}
            aria-label="Close menu overlay"
          />
        </div>
      )}
    </>
  );
}

function SidebarLink({
  to,
  label,
  icon: Icon,
  active,
  onClick,
}: {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  active?: boolean;
  onClick?: () => void;
}) {
  // The docs and the Coding Agent are their own sites, so these links leave
  // the console instead of routing inside it.
  const external = /^https?:\/\//.test(to);
  if (external || to.startsWith("/docs")) {
    return (
      <a
        href={external ? to : docsHref(to)}
        onClick={onClick}
        className="flex items-center gap-2 rounded px-2 py-1.5 font-mono text-xs text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
      >
        <Icon className="h-3.5 w-3.5" />
        <span className="truncate">{label}</span>
      </a>
    );
  }
  return (
    <Link
      to={to}
      onClick={onClick}
      className={cn(
        "flex items-center gap-2 rounded px-2 py-1.5 font-mono text-xs transition",
        active
          ? "bg-primary/10 text-primary"
          : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      <span className="truncate">{label}</span>
      {/* Read from the same map the route gate reads, so the badge cannot
          promise something different from what the page does. */}
      {isComingSoon(to) && (
        <span className="ml-auto shrink-0 rounded border border-border px-1 py-px font-mono text-[9.5px] uppercase tracking-wide text-meta">
          Soon
        </span>
      )}
    </Link>
  );
}

// Compact dark/light toggle for the sidebar footer.
function ThemeButton() {
  const theme = useTheme((s) => s.theme);
  const toggle = useTheme((s) => s.toggle);
  return (
    <button
      onClick={toggle}
      className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-1 font-mono text-[10.5px] text-meta hover:border-primary hover:text-primary"
      title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      aria-label="Toggle theme"
    >
      {theme === "dark" ? <Sun className="h-3 w-3" /> : <Moon className="h-3 w-3" />}
      {theme === "dark" ? "Light" : "Dark"}
    </button>
  );
}

/** Switch between the guided and the full console. */
function ModeSwitch({
  label,
  hint,
  onClick,
}: {
  label: string;
  hint: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      title={hint}
      className="mt-4 flex w-full items-center gap-2 rounded px-2 py-1.5 text-left font-mono text-[11px] text-meta transition hover:border-primary hover:text-primary"
    >
      <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 truncate">{label}</span>
    </button>
  );
}
