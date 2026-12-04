import { Link, useRouterState } from "@tanstack/react-router";
import { ResizeHandle } from "./ResizeHandle";
import { useResizable } from "@/hooks/useResizable";
import {
  ArrowLeftRight,
  Bot,
  Coins,
  Flag,
  FolderKanban,
  GraduationCap,
  BookOpen,
  ChevronDown,
  Code2,
  Compass,
  Home,
  LayoutDashboard,
  Store,
  Trophy,
  Moon,
  PanelLeft,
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
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { WalletPanel } from "@/components/web3/WalletPanel";

import { NetworkSelector } from "@/components/web3/NetworkSelector";
import { Logo } from "@/components/shared/Logo";
import { useUi } from "@/lib/ui-state";
import { useTheme } from "@/lib/theme";
import { CODING_AGENT_PATH, hackathonHref, docsHref } from "@/lib/site-hosts";
import { useConsoleMode } from "@/lib/console-mode";
import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useAnimateAfterMount } from "@/hooks/useAnimateAfterMount";

/** DevStation Hackathons is its own app: hackathon.<root> in production. */
const HACKATHON_URL = hackathonHref();

const NAV = [
  { to: "/overview", label: "Overview", icon: Home, exact: true },
  { to: "/wallet", label: "Wallet", icon: Wallet },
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
      { to: "/launchkit/deploy", label: "Deploy", icon: Rocket },
      { to: "/launchkit/plugins", label: "QIE Apps", icon: Puzzle },
      { to: CODING_AGENT_PATH, label: "Roots", icon: Bot },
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
  const [closedSections, toggleSection] = useClosedSections();

  return (
    <>
      {/* The toggle sits top-left, where the collapsed rail leaves it too. */}
      <div className="flex items-center gap-2 px-2.5 pb-2 pt-3">
        <button
          onClick={onNavigate ?? toggleSidebar}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground"
          aria-label={onNavigate ? "Close menu" : "Close sidebar"}
          title={onNavigate ? "Close menu" : "Close sidebar"}
        >
          {onNavigate ? (
            <X className="h-[18px] w-[18px]" />
          ) : (
            <PanelLeft className="h-[18px] w-[18px]" />
          )}
        </button>
        <div className="min-w-0 flex-1">
          <Logo />
        </div>
        <ThemeButton />
      </div>

      {/* A link in the wallet panel (the swap) closes the phone menu too. */}
      <div
        className="px-3 pb-3"
        onClickCapture={(e) => {
          if ((e.target as HTMLElement).closest("a")) onNavigate?.();
        }}
      >
        <WalletPanel />
      </div>

      <nav className="sidebar-scroll flex-1 space-y-px overflow-y-auto px-2 pb-3">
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
              const open = !closedSections.includes(entry.section);
              return (
                <div key={entry.section} className="mt-3">
                  <button
                    onClick={() => toggleSection(entry.section!)}
                    aria-expanded={open}
                    className="group flex w-full items-center gap-1 rounded-md px-2.5 py-1 text-left font-sans text-xs text-meta transition hover:text-muted-foreground"
                  >
                    {entry.section}
                    <ChevronDown
                      className={cn(
                        "h-3 w-3 transition-transform duration-200",
                        !open && "-rotate-90",
                      )}
                    />
                  </button>
                  {open && (
                    <div className="mt-0.5 space-y-px duration-200 animate-in fade-in">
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
                  )}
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

      <div className="border-t border-border px-3 py-3">
        <div className="mb-1.5 px-0.5 font-sans text-xs text-meta">Network</div>
        <NetworkSelector />
        <div className="mt-2 px-0.5 font-mono text-[10.5px] text-meta">DevStation v1.0</div>
      </div>
    </>
  );
}

const SECTIONS_KEY = "devstation-sidebar-closed-sections";

/** Which sections are folded away, remembered in this browser. Read after
 *  mount, so the server and the first client render agree (all open). */
function useClosedSections(): [string[], (section: string) => void] {
  const [closed, setClosed] = useState<string[]>([]);
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? "[]");
      if (Array.isArray(v)) setClosed(v.filter((x): x is string => typeof x === "string"));
    } catch {
      /* all open */
    }
  }, []);
  const toggle = (section: string) =>
    setClosed((prev) => {
      const next = prev.includes(section) ? prev.filter((s) => s !== section) : [...prev, section];
      try {
        localStorage.setItem(SECTIONS_KEY, JSON.stringify(next));
      } catch {
        /* the choice lasts for this visit */
      }
      return next;
    });
  return [closed, toggle];
}

export const SIDEBAR_WIDTH_KEY = "devstation-sidebar-w";

export function Sidebar() {
  const { mobileNavOpen, closeMobileNav, sidebarCollapsed } = useUi();
  const width = useResizable(SIDEBAR_WIDTH_KEY, 264, 200, 420);
  const animate = useAnimateAfterMount();
  // The page beside the rail pads by the same width (AppShell).
  useEffect(() => {
    document.documentElement.style.setProperty("--sidebar-w", `${width.size}px`);
  }, [width.size]);

  return (
    <>
      {/* Desktop rail: slides out of view when closed, and back in. */}
      <aside
        inert={sidebarCollapsed || undefined}
        aria-hidden={sidebarCollapsed || undefined}
        className={cn(
          "console-rail fixed inset-y-0 left-0 z-40 hidden w-[var(--sidebar-w,16.5rem)] flex-col border-r border-border bg-surface md:flex",
          animate && "transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]",
          sidebarCollapsed ? "-translate-x-full" : "translate-x-0",
        )}
      >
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
  // The docs and the hackathon app are their own sites, so these links leave
  // the console instead of routing inside it.
  const external = /^https?:\/\//.test(to);
  const cls = cn(
    "flex items-center gap-3 rounded-lg px-2.5 py-1 font-sans text-sm transition-colors",
    active
      ? "bg-foreground/[0.08] text-foreground"
      : "text-foreground/75 hover:bg-foreground/[0.05] hover:text-foreground",
  );
  const body = (
    <>
      <Icon
        className={cn("h-4 w-4 shrink-0", active ? "text-foreground" : "text-muted-foreground")}
      />
      <span className="truncate">{label}</span>
    </>
  );
  if (external || to.startsWith("/docs")) {
    return (
      <a href={external ? to : docsHref(to)} onClick={onClick} className={cls}>
        {body}
      </a>
    );
  }
  return (
    <Link to={to} onClick={onClick} aria-current={active ? "page" : undefined} className={cls}>
      {body}
    </Link>
  );
}

// Compact dark/light toggle for the sidebar footer.
function ThemeButton() {
  const theme = useTheme((s) => s.theme);
  const toggle = useTheme((s) => s.toggle);
  const label = theme === "dark" ? "Switch to light theme" : "Switch to dark theme";
  return (
    <button
      onClick={toggle}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground"
      title={label}
      aria-label={label}
    >
      {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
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
      className="mt-3 flex w-full items-center gap-3 rounded-lg px-2.5 py-1 text-left font-sans text-sm text-meta transition-colors hover:bg-foreground/[0.05] hover:text-foreground"
    >
      <ArrowLeftRight className="h-4 w-4 shrink-0" />
      <span className="min-w-0 truncate">{label}</span>
    </button>
  );
}
