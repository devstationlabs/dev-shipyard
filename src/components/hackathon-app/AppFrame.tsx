import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import {
  FolderGit2,
  LogOut,
  Menu,
  Plus,
  Trophy,
  User as UserIcon,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { LogoMark } from "@/components/shared/Logo";
import { authAction, initials, useMe, useRefreshMe } from "@/lib/users/client";
import { consoleHref, docsHref } from "@/lib/site-hosts";
import { cn } from "@/lib/utils";
import { NotificationsBell } from "./Notifications";

// DevStation Hackathons' own frame: a header with the hackathon app's
// navigation and account, and a footer. Not the console's sidebar: this is a
// separate app at hackathon.devstation.online.

export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground",
        className ?? "h-8 w-8",
      )}
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}

function AccountMenu() {
  const me = useMe();
  const refresh = useRefreshMe();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const user = me.data?.user;
  if (me.isLoading) return <span className="h-9 w-20 animate-pulse rounded-full bg-white/20" />;
  if (!user) {
    return (
      <Link
        to="/hackathons/signin"
        className="whitespace-nowrap rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-[0_6px_20px_-6px_rgba(242,90,44,0.6)] hover:bg-primary-hover"
      >
        Sign in
      </Link>
    );
  }
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-full p-0.5 hover:bg-surface-2"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Your account"
      >
        <Avatar name={user.name} />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-60 rounded-2xl border border-border bg-surface p-1.5 text-foreground shadow-xl"
          onMouseLeave={() => setOpen(false)}
        >
          <div className="border-b border-border px-3 py-2">
            <div className="truncate text-sm font-semibold text-foreground">{user.name}</div>
            <div className="truncate text-xs text-meta">{user.email}</div>
          </div>
          <Link
            to="/hackathons/me"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-foreground hover:bg-surface-2"
            role="menuitem"
          >
            <FolderGit2 className="h-4 w-4 text-meta" /> Your projects and hackathons
          </Link>
          <Link
            to="/hackathons/p/new"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-foreground hover:bg-surface-2"
            role="menuitem"
          >
            <Plus className="h-4 w-4 text-meta" /> New project
          </Link>
          <Link
            to="/hackathons/teams"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-foreground hover:bg-surface-2"
            role="menuitem"
          >
            <Users className="h-4 w-4 text-meta" /> Your teams
          </Link>
          <Link
            to="/hackathons/teams/new"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-foreground hover:bg-surface-2"
            role="menuitem"
          >
            <UserPlus className="h-4 w-4 text-meta" /> Create a team
          </Link>
          <Link
            to="/hackathons/u/$userId"
            params={{ userId: user.id }}
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-foreground hover:bg-surface-2"
            role="menuitem"
          >
            <UserIcon className="h-4 w-4 text-meta" /> Public profile
          </Link>
          <Link
            to="/hackathons/account"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-foreground hover:bg-surface-2"
            role="menuitem"
          >
            <Trophy className="h-4 w-4 text-meta" /> Account and wallet
          </Link>
          <button
            role="menuitem"
            onClick={async () => {
              await authAction("logout").catch(() => {});
              await refresh();
              setOpen(false);
              navigate({ to: "/hackathons" });
            }}
            className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm text-foreground hover:bg-surface-2"
          >
            <LogOut className="h-4 w-4 text-meta" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

const NAV = [
  { to: "/hackathons", label: "Hackathons", exact: true },
  { to: "/hackathons/projects", label: "Gallery", exact: false },
  { to: "/hackathons/host", label: "Host a hackathon", exact: false },
] as const;

/** Pages that open on a dark hero: the header sits clear over it. */
const NOT_EVENTS = new Set([
  "account",
  "forgot",
  "host",
  "me",
  "new",
  "p",
  "projects",
  "signin",
  "signup",
  "teams",
  "terms",
  "verify",
  "u",
]);
function opensOnHero(pathname: string): boolean {
  const parts = pathname.replace(/\/+$/, "").split("/").filter(Boolean);
  if (parts[0] !== "hackathons") return false;
  if (parts.length === 1) return true;
  return parts.length === 2 && !NOT_EVENTS.has(parts[1]);
}

export function AppFrame({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const hero = opensOnHero(pathname);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  // The hackathon app's own look, on <html> so dialogs and menus share it.
  useEffect(() => {
    document.documentElement.classList.add("summit-app");
    return () => document.documentElement.classList.remove("summit-app");
  }, []);
  useEffect(() => setMenu(false), [pathname]);
  const clear = hero && !scrolled && !menu;

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header
        className={cn(
          "fixed inset-x-0 top-0 z-40 transition-colors duration-300",
          clear
            ? "bg-transparent text-white"
            : "border-b border-border/70 bg-background/85 text-foreground backdrop-blur-md",
        )}
      >
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
          <Link
            to="/hackathons"
            className="flex shrink-0 items-center gap-2"
            aria-label="DevStation Hackathons home"
          >
            <LogoMark className="h-7 w-7" />
            <span className="text-[15px] font-semibold tracking-tight">
              DevStation{" "}
              <span className={clear ? "text-white/70" : "text-muted-foreground"}>Hackathons</span>
            </span>
          </Link>
          <nav
            className="absolute left-1/2 hidden -translate-x-1/2 items-center gap-1 lg:flex"
            aria-label="Main"
          >
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                activeOptions={{ exact: n.exact }}
                className={cn(
                  "rounded-full px-3.5 py-1.5 text-sm transition-colors",
                  clear
                    ? "text-white/80 hover:text-white"
                    : "text-muted-foreground hover:text-foreground",
                )}
                activeProps={{
                  className: clear ? "!text-white font-medium" : "!text-foreground font-medium",
                }}
              >
                {n.label}
              </Link>
            ))}
            <a
              href={consoleHref("/overview")}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-sm transition-colors",
                clear
                  ? "text-white/80 hover:text-white"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Build on QIE
            </a>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <NotificationsBell clear={clear} />
            <AccountMenu />
            <button
              className={cn(
                "rounded-full p-2 lg:hidden",
                clear ? "text-white hover:bg-white/10" : "text-foreground hover:bg-surface-2",
              )}
              onClick={() => setMenu((v) => !v)}
              aria-label={menu ? "Close menu" : "Open menu"}
              aria-expanded={menu}
            >
              {menu ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>
        {menu && (
          <nav className="border-t border-border px-4 pb-4 pt-2 lg:hidden" aria-label="Main">
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                className="block rounded-lg px-3 py-2.5 text-[15px] text-foreground hover:bg-surface-2"
              >
                {n.label}
              </Link>
            ))}
            <a
              href={consoleHref("/overview")}
              className="block rounded-lg px-3 py-2.5 text-[15px] text-foreground hover:bg-surface-2"
            >
              Build on QIE
            </a>
          </nav>
        )}
      </header>
      <main className={cn("flex-1", !hero && "pt-16")}>{children}</main>
      <Footer />
    </div>
  );
}

function Footer() {
  const cols: Array<{
    title: string;
    links: Array<{ label: string; to?: string; href?: string }>;
  }> = [
    {
      title: "Hackathons",
      links: [
        { label: "Browse", to: "/hackathons" },
        { label: "Gallery", to: "/hackathons/projects" },
        { label: "Your projects", to: "/hackathons/me" },
        { label: "Host a hackathon", to: "/hackathons/host" },
      ],
    },
    {
      title: "Build",
      links: [
        { label: "DevStation console", href: consoleHref("/overview") },
        { label: "Deploy a contract", href: consoleHref("/launchkit/deploy") },
        { label: "Docs", href: docsHref("/docs") },
      ],
    },
    {
      title: "DevStation",
      links: [
        { label: "How hackathons work", href: docsHref("/docs/hackathons") },
        { label: "Terms and privacy", to: "/hackathons/terms" },
        { label: "Contact", href: "mailto:devstationlabs@gmail.com" },
      ],
    },
  ];
  return (
    <footer className="bg-[#0b0b0e] text-white">
      <div className="mx-auto max-w-6xl px-4 pb-8 pt-14 sm:px-6">
        <div className="grid gap-10 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <Link to="/hackathons" className="flex items-center gap-2">
              <LogoMark className="h-7 w-7" />
              <span className="text-[15px] font-semibold">DevStation Hackathons</span>
            </Link>
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-white/60">
              Hackathons and bounties for the QIE ecosystem. Register with email, build in
              DevStation, submit what you deployed and get paid on chain.
            </p>
          </div>
          {cols.map((c) => (
            <div key={c.title}>
              <div className="text-xs text-white/45">{c.title}</div>
              <ul className="mt-4 space-y-2.5 text-sm">
                {c.links.map((l) => (
                  <li key={l.label}>
                    {l.to ? (
                      <Link to={l.to} className="text-white/85 hover:text-white">
                        {l.label}
                      </Link>
                    ) : (
                      <a href={l.href} className="text-white/85 hover:text-white">
                        {l.label}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-14 flex flex-col gap-2 border-t border-white/10 pt-6 text-xs text-white/45 sm:flex-row sm:justify-between">
          <span>© {new Date().getFullYear()} DevStation Labs</span>
          <span>Built on QIE</span>
        </div>
      </div>
    </footer>
  );
}
