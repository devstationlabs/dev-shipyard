import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import {
  ArrowUpRight,
  Bell,
  BookOpen,
  CreditCard,
  Globe,
  LayoutGrid,
  LayoutTemplate,
  LogIn,
  MessageSquareHeart,
  PanelLeftClose,
  Plug,
  Plus,
  Search,
  Shield,
  Terminal,
} from "lucide-react";
import { LogoMark } from "@/components/shared/Logo";
import { initials, useAuth } from "@/hooks/useAuth";
import { fetchAccess, type Access } from "@/lib/coding-agent/account-client";
import { agentPath, AGENT_PATH } from "@/lib/coding-agent/paths";
import { useProjects, type AppProject } from "@/lib/coding-agent/projects";
import { ago } from "@/lib/coding-agent/steps";
import { consoleHref, docsHref } from "@/lib/site-hosts";
import { cn } from "@/lib/utils";

// The agent's sidebar on a larger screen: a new project and search on top,
// the projects as a list of threads (each one conversation, its files and its
// app), and the rest of the app underneath: templates, credits, connected
// accounts, updates, help and the way back to the DevStation console. Pages
// other than the workspace (credits, account…) show it too, so the agent
// reads as one app.

/** Whether the sidebar is folded away, remembered on this device. */
const FOLD_KEY = "devstation-agent-sidebar";

export function useSidebarFolded(): [boolean, (v: boolean) => void] {
  const [folded, setFolded] = useState(false);
  useEffect(() => {
    try {
      setFolded(localStorage.getItem(FOLD_KEY) === "1");
    } catch {
      /* storage blocked: start open */
    }
  }, []);
  return [
    folded,
    (v: boolean) => {
      setFolded(v);
      try {
        localStorage.setItem(FOLD_KEY, v ? "1" : "0");
      } catch {
        /* not remembered */
      }
    },
  ];
}

export function AgentSidebar({
  activeId = null,
  onOpen,
  onNew,
  onTemplates,
  onNews,
  newsDot,
  onSignIn,
  onFold,
  current,
  wide = false,
}: {
  activeId?: string | null;
  /** Open a project in place; without it, a link to the workspace. */
  onOpen?: (id: string) => void;
  onNew?: () => void;
  onTemplates?: () => void;
  onNews?: () => void;
  newsDot?: boolean;
  onSignIn?: () => void;
  onFold?: () => void;
  /** The page shown, highlighted in the list ("credits", "account"…). */
  current?: string;
  /** Fill the space it is put in (the phone's drawer), not a fixed rail. */
  wide?: boolean;
}) {
  const account = useAuth((s) => s.account);
  const projects = useProjects((s) => s.projects);
  const [query, setQuery] = useState("");
  const [access, setAccess] = useState<Access | null>(null);
  useEffect(() => {
    void useProjects.getState().hydrate();
  }, []);
  useEffect(() => {
    if (account) void fetchAccess().then(setAccess);
    else setAccess(null);
  }, [account]);

  const q = query.trim().toLowerCase();
  const sorted = [...projects].sort((a, b) => b.updatedAt - a.updatedAt);
  const shown = q ? sorted.filter((p) => p.name.toLowerCase().includes(q)) : sorted;
  const plan =
    access?.plan === "pro"
      ? "Pro"
      : access && access.claimed > 0
        ? `$${access.balance.toFixed(2)} credit`
        : "Free plan";

  return (
    <aside
      aria-label="Coding Agent"
      className={cn(
        "flex h-full shrink-0 flex-col bg-[color-mix(in_oklab,var(--surface)_55%,var(--background))]",
        wide ? "w-full" : "w-[264px] border-r border-border",
      )}
    >
      <div className="flex items-center gap-2.5 px-4 pb-3 pt-4">
        <a href={AGENT_PATH} className="flex min-w-0 flex-1 items-center gap-2.5">
          <LogoMark className="h-7 w-7 shrink-0" />
          <span className="min-w-0">
            <span className="block truncate text-[14.5px] font-semibold tracking-tight text-foreground">
              Dev<span className="text-primary">Station</span>
            </span>
            <span className="agent-label block !text-[9.5px]">Coding Agent</span>
          </span>
        </a>
        {onFold && (
          <button
            onClick={onFold}
            aria-label={wide ? "Close menu" : "Hide the sidebar"}
            title={wide ? "Close menu" : "Hide the sidebar"}
            className="rounded-lg p-1.5 text-meta transition hover:bg-surface-2 hover:text-foreground"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="space-y-1.5 px-3">
        {onNew ? (
          <button onClick={onNew} className={newButton}>
            <NewIcon /> New project
          </button>
        ) : (
          <a href={AGENT_PATH} className={newButton}>
            <NewIcon /> New project
          </a>
        )}
        <label className="flex h-9 items-center gap-2 rounded-xl px-3 text-meta transition focus-within:bg-surface-2 hover:bg-surface-2/60">
          <Search className="h-4 w-4 shrink-0" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects"
            aria-label="Search projects"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-meta focus:outline-none"
          />
        </label>
        <NavItem
          icon={LayoutTemplate}
          onClick={onTemplates}
          href={onTemplates ? undefined : `${AGENT_PATH}?tab=templates`}
        >
          Templates
        </NavItem>
      </div>

      <div className="mt-4 flex items-center justify-between px-5 pb-1.5">
        <span className="agent-label">Projects</span>
        <span className="font-mono text-[10.5px] text-meta">{projects.length}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {projects.length === 0 ? (
          <p className="px-2 py-3 text-[12.5px] leading-5 text-meta">
            Each project is one conversation with the agent, with its files and its app.
          </p>
        ) : shown.length === 0 ? (
          <p className="px-2 py-3 text-[12.5px] text-meta">No project matches.</p>
        ) : (
          <ul className="space-y-0.5">
            {shown.map((p) => (
              <li key={p.id}>
                <ProjectRow project={p} active={p.id === activeId} onOpen={onOpen} />
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-0.5 border-t border-border px-3 py-2.5">
        {account && (
          <>
            <NavItem icon={CreditCard} href={agentPath("credits")} active={current === "credits"}>
              Credits
              <span className="ml-auto truncate font-mono text-[10.5px] text-meta">{plan}</span>
            </NavItem>
            <NavItem icon={Plug} href={agentPath("connections")} active={current === "connections"}>
              Connected accounts
            </NavItem>
          </>
        )}
        <NavItem
          icon={Bell}
          onClick={onNews}
          href={onNews ? undefined : agentPath("updates")}
          active={current === "updates"}
          dot={newsDot}
        >
          Updates
        </NavItem>
        <NavItem
          icon={MessageSquareHeart}
          href={agentPath("feedback")}
          active={current === "feedback"}
        >
          Feedback
        </NavItem>
        {access?.admin && (
          <NavItem icon={Shield} href={agentPath("admin/stats")} active={current === "admin"}>
            Admin
          </NavItem>
        )}
        <NavItem icon={BookOpen} href={docsHref("/docs/coding-agent")}>
          Docs
        </NavItem>
        <NavItem icon={LayoutGrid} href={consoleHref()}>
          DevStation console
          <ArrowUpRight className="ml-auto h-3.5 w-3.5 text-meta" />
        </NavItem>
      </div>

      <div className="border-t border-border p-3">
        {account ? (
          <a
            href={agentPath("account")}
            className={cn(
              "flex items-center gap-2.5 rounded-xl p-1.5 transition hover:bg-surface-2",
              current === "account" && "bg-surface-2",
            )}
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-primary/80 to-primary-hover text-[12px] font-semibold text-primary-foreground">
              {initials(account)}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium text-foreground">
                {account.name ?? account.email.split("@")[0]}
              </span>
              <span className="block truncate text-[11.5px] text-meta">{account.email}</span>
            </span>
          </a>
        ) : (
          <button
            onClick={onSignIn}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-foreground px-4 py-2 text-[13px] font-medium text-background transition hover:opacity-90"
          >
            <LogIn className="h-4 w-4" /> Sign in
          </button>
        )}
        <a
          href={docsHref("/docs/cli/install")}
          className="mt-2 flex items-center gap-1.5 px-1.5 text-[11.5px] text-meta transition hover:text-muted-foreground"
        >
          <Terminal className="h-3.5 w-3.5" /> The same agent runs in your terminal
        </a>
      </div>
    </aside>
  );
}

const newButton =
  "flex h-10 w-full items-center gap-2.5 rounded-xl border border-border bg-surface px-3 text-[13.5px] font-medium text-foreground shadow-sm shadow-black/20 transition hover:border-primary/40 hover:bg-surface-2";

function NewIcon() {
  return (
    <span className="flex h-5 w-5 items-center justify-center rounded-md bg-primary text-primary-foreground">
      <Plus className="h-3.5 w-3.5" />
    </span>
  );
}

function ProjectRow({
  project: p,
  active,
  onOpen,
}: {
  project: AppProject;
  active: boolean;
  onOpen?: (id: string) => void;
}) {
  const body = (
    <>
      <span
        aria-hidden
        className={cn(
          "h-1.5 w-1.5 shrink-0 rounded-full",
          p.liveUrl ? "bg-success" : active ? "bg-primary" : "bg-border",
        )}
      />
      <span className="min-w-0 flex-1 truncate text-[13px]">{p.name}</span>
      {p.liveUrl && <Globe className="h-3 w-3 shrink-0 text-meta" aria-label="Published" />}
      <span className="shrink-0 font-mono text-[10.5px] text-meta">{ago(p.updatedAt)}</span>
    </>
  );
  const cls = cn(
    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition",
    active
      ? "bg-surface-2 text-foreground"
      : "text-foreground/80 hover:bg-surface-2/60 hover:text-foreground",
  );
  return onOpen ? (
    <button onClick={() => onOpen(p.id)} className={cls} aria-current={active ? "page" : undefined}>
      {body}
    </button>
  ) : (
    <a href={`${AGENT_PATH}?project=${encodeURIComponent(p.id)}`} className={cls}>
      {body}
    </a>
  );
}

function NavItem({
  icon: Icon,
  children,
  href,
  onClick,
  active,
  dot,
}: {
  icon: ComponentType<{ className?: string }>;
  children: ReactNode;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  dot?: boolean;
}) {
  const cls = cn(
    "relative flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] transition",
    active
      ? "bg-surface-2 text-foreground"
      : "text-muted-foreground hover:bg-surface-2/60 hover:text-foreground",
  );
  const inner = (
    <>
      <Icon className="h-4 w-4 shrink-0" />
      {children}
      {dot && <span className="absolute left-[22px] top-1.5 h-1.5 w-1.5 rounded-full bg-primary" />}
    </>
  );
  return href ? (
    <a href={href} className={cls} aria-current={active ? "page" : undefined}>
      {inner}
    </a>
  ) : (
    <button onClick={onClick} className={cls}>
      {inner}
    </button>
  );
}

/** Whether the screen is wide enough to keep the sidebar beside the work. */
export function wideScreen(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches;
}

/**
 * The agent's frame: the sidebar on the left (on a wide screen, unless folded
 * away), the page beside it. `menu` is what a page's menu button should do:
 * unfold the sidebar on a wide screen, otherwise open the drawer it is given.
 */
export function AgentFrame({
  sidebar,
  children,
}: {
  sidebar: (fold: () => void) => ReactNode;
  children: (menu: { visible: boolean; open: (drawer: () => void) => void }) => ReactNode;
}) {
  const [folded, setFolded] = useSidebarFolded();
  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      {!folded && <div className="hidden h-full lg:flex">{sidebar(() => setFolded(true))}</div>}
      <div className="relative flex min-w-0 flex-1 flex-col">
        {children({
          visible: !folded,
          open: (drawer) => (wideScreen() && folded ? setFolded(false) : drawer()),
        })}
      </div>
    </div>
  );
}
