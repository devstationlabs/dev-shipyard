import { Link, useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { LogOut, Menu, Trophy, User as UserIcon, X } from "lucide-react";
import { LogoMark } from "@/components/shared/Logo";
import { authAction, initials, useMe, useRefreshMe } from "@/lib/users/client";
import { consoleHref, docsHref } from "@/lib/site-hosts";
import { cn } from "@/lib/utils";

// DevStation Hackathons' own frame: a header with the hackathon app's
// navigation and account, and a footer. Not the console's sidebar: this is a
// separate app at hackathon.devstation.online.

export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full bg-primary/15 font-mono text-[11px] font-bold text-primary",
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
  if (me.isLoading) return <span className="h-8 w-20 animate-pulse rounded bg-surface-2" />;
  if (!user) {
    return (
      <div className="flex items-center gap-2">
        <Link
          to="/hackathons/signin"
          className="whitespace-nowrap rounded px-2 py-1.5 text-sm font-medium text-muted-foreground hover:text-foreground sm:px-3"
        >
          Sign in
        </Link>
        <Link
          to="/hackathons/signup"
          className="whitespace-nowrap rounded bg-primary px-2.5 py-1.5 text-sm font-semibold text-primary-foreground hover:bg-primary-hover sm:px-3"
        >
          Sign up
        </Link>
      </div>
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
          className="absolute right-0 z-50 mt-2 w-56 rounded-lg border border-border bg-surface p-1 shadow-xl"
          onMouseLeave={() => setOpen(false)}
        >
          <div className="border-b border-border px-3 py-2">
            <div className="truncate text-sm font-semibold text-foreground">{user.name}</div>
            <div className="truncate text-xs text-meta">{user.email}</div>
          </div>
          <Link
            to="/hackathons/u/$userId"
            params={{ userId: user.id }}
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 rounded px-3 py-2 text-sm text-foreground hover:bg-surface-2"
            role="menuitem"
          >
            <UserIcon className="h-4 w-4 text-meta" /> Public profile
          </Link>
          <Link
            to="/hackathons/account"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 rounded px-3 py-2 text-sm text-foreground hover:bg-surface-2"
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
  { to: "/hackathons/projects", label: "Projects", exact: false },
] as const;

export function AppFrame({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4 sm:px-6">
          <Link
            to="/hackathons"
            className="flex items-center gap-2"
            aria-label="DevStation Hackathons home"
          >
            <LogoMark className="h-7 w-7" />
            <span className="font-mono text-sm font-bold leading-tight text-foreground">
              DevStation <span className="text-primary">Hackathons</span>
            </span>
          </Link>
          <nav className="ml-4 hidden items-center gap-1 md:flex" aria-label="Main">
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                activeOptions={{ exact: n.exact }}
                className="rounded px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"
                activeProps={{ className: "text-foreground font-semibold" }}
              >
                {n.label}
              </Link>
            ))}
            <a
              href={consoleHref("/overview")}
              className="rounded px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"
            >
              Build on QIE
            </a>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <AccountMenu />
            <button
              className="rounded p-1.5 text-meta hover:bg-surface-2 md:hidden"
              onClick={() => setMenu((v) => !v)}
              aria-label={menu ? "Close menu" : "Open menu"}
            >
              {menu ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>
        {menu && (
          <nav className="border-t border-border px-4 py-2 md:hidden" aria-label="Main">
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                onClick={() => setMenu(false)}
                className="block rounded px-2 py-2 text-sm text-foreground hover:bg-surface-2"
              >
                {n.label}
              </Link>
            ))}
            <a
              href={consoleHref("/overview")}
              className="block rounded px-2 py-2 text-sm text-foreground hover:bg-surface-2"
            >
              Build on QIE
            </a>
          </nav>
        )}
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-6 text-xs text-meta sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>DevStation Hackathons: build on QIE, ship, get paid.</span>
          <div className="flex flex-wrap gap-4">
            <a href={docsHref("/docs/hackathons")} className="hover:text-foreground">
              How it works
            </a>
            <a href={consoleHref("/overview")} className="hover:text-foreground">
              DevStation console
            </a>
            <Link to="/hackathons/terms" className="hover:text-foreground">
              Terms and privacy
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
