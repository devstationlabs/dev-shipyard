import { useState } from "react";
import {
  LayoutTemplate,
  MessageSquareHeart,
  BarChart3,
  Cookie,
  Crown,
  Plug,
  Download,
  ExternalLink,
  GitFork,
  Github,
  GitPullRequest,
  LifeBuoy,
  LogOut,
  Moon,
  Pencil,
  Rocket,
  Sun,
  Terminal,
  Trash2,
  UserRound,
  Users,
  Gauge,
} from "lucide-react";
import { useTheme } from "@/lib/theme";
import { initials, useAuth } from "@/hooks/useAuth";
import { useConsent } from "@/lib/consent";
import type { AppProject } from "@/lib/coding-agent/projects";
import { ago } from "@/lib/coding-agent/steps";
import { docsHref } from "@/lib/site-hosts";
import { cn } from "@/lib/utils";
import { Modal, Segmented, SheetRow } from "./primitives";

// The sheets that slide up from the bottom: the workspace (Base44's
// workspace-and-credits sheet, with real numbers in place of credits), the
// updates panel (Base44's notifications / latest news), and the project's
// settings list (Muse's settings sheet: one row per thing, a chevron each).

export function AccountSheet({
  projects,
  onSignIn,
  onEditName,
  onClose,
  plan,
  onUpgrade: _onUpgrade,
  onConnectors,
  admin,
}: {
  projects: AppProject[];
  onSignIn: () => void;
  onEditName: () => void;
  onClose: () => void;
  /** "Pro", "$4.20 credit" or "Free", for the plan row. */
  plan?: string;
  onUpgrade: () => void;
  onConnectors: () => void;
  admin?: boolean;
}) {
  const account = useAuth((s) => s.account);
  const updateProfile = useAuth((s) => s.updateProfile);
  const signOut = useAuth((s) => s.signOut);
  const manageCookies = useConsent((s) => s.manage);
  const theme = useTheme((s) => s.theme);
  const toggleTheme = useTheme((s) => s.toggle);

  return (
    <Modal onClose={onClose}>
      <div className="flex items-center gap-3 border-b border-border pb-4">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-[15.5px] font-semibold text-foreground/85">
          {account ? initials(account) : "DS"}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[16px] font-semibold text-foreground">
            {account
              ? `${account.name ?? account.email.split("@")[0]}'s Workspace`
              : "Your workspace"}
          </p>
          <p className="truncate text-[13px] text-muted-foreground">
            {plural(projects.length, "project")} · {account ? account.email : "not signed in"}
          </p>
        </div>
      </div>

      {!account && (
        <button
          onClick={() => {
            onClose();
            onSignIn();
          }}
          className="mt-4 w-full rounded-xl border border-primary py-2.5 text-[14.5px] font-medium text-primary transition hover:bg-primary/10"
        >
          Sign in or create an account
        </button>
      )}

      <p className="mt-5 px-2 text-[12.5px] text-muted-foreground">Workspace</p>
      {account && (
        <SheetRow
          icon={UserRound}
          detail={account.name ?? undefined}
          onClick={() => {
            onClose();
            onEditName();
          }}
        >
          Your name
        </SheetRow>
      )}
      {account && (
        <SheetRow icon={Crown} detail={plan} href="/agent/credits">
          Credits and usage
        </SheetRow>
      )}
      {account && (
        <SheetRow
          icon={Plug}
          onClick={() => {
            onClose();
            onConnectors();
          }}
        >
          Connected accounts
        </SheetRow>
      )}
      {admin && (
        <>
          <SheetRow icon={BarChart3} href="/agent/admin/stats">
            DevStation stats
          </SheetRow>
          <SheetRow icon={LayoutTemplate} href="/agent/admin/templates">
            Community templates
          </SheetRow>
          <SheetRow icon={Users} href="/agent/admin/access">
            Access and waitlist
          </SheetRow>
          <SheetRow icon={Gauge} href="/agent/admin/limits">
            Credit and limits
          </SheetRow>
          <SheetRow icon={MessageSquareHeart} href="/agent/admin/feedback">
            Feedback
          </SheetRow>
        </>
      )}
      <SheetRow
        icon={theme === "dark" ? Sun : Moon}
        onClick={() => {
          toggleTheme();
          // Signed in: the choice follows the account to other devices.
          if (account) void updateProfile({ theme: theme === "dark" ? "light" : "dark" });
        }}
        detail={theme === "dark" ? "Dark" : "Light"}
        chevron={false}
      >
        Appearance
      </SheetRow>
      <SheetRow
        icon={Cookie}
        onClick={() => {
          onClose();
          manageCookies(true);
        }}
      >
        Cookie preferences
      </SheetRow>
      <SheetRow icon={LifeBuoy} href={docsHref("/docs/coding-agent")}>
        Help
      </SheetRow>
      <SheetRow icon={Terminal} href={docsHref("/docs/cli/install")}>
        Install the CLI
      </SheetRow>

      {account && (
        <>
          <div className="my-2 border-t border-border" />
          <SheetRow
            icon={LogOut}
            chevron={false}
            onClick={() => {
              onClose();
              void signOut();
            }}
          >
            Sign out
          </SheetRow>
        </>
      )}
    </Modal>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A reply as one line of plain text: Markdown marks and line breaks removed. */
function plain(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>]+/g, "")
    .replace(/^\s*[-+]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Changes worth knowing about, newest first. Real features only. */
const NEWS: { title: string; body: string; date: string; href: string; tint: string }[] = [
  {
    title: "A new Coding Agent",
    body: "Watch the agent's plan and every command it runs, open any step to see its output, and send a preview error straight back with Fix with agent.",
    date: "2026-10-30",
    href: "/docs/coding-agent",
    tint: "from-primary/70 to-warning/40",
  },
  {
    title: "Signed CLI releases",
    body: "Every CLI release is built in CI and signed with Sigstore. The installer and devstation upgrade check the signature for the exact version.",
    date: "2026-10-28",
    href: "/docs/cli/install",
    tint: "from-info/70 to-success/30",
  },
  {
    title: "Verified auto-labels",
    body: "Contracts you deploy through DevStation get a trusted label, published only after the chain shows your wallet created them.",
    date: "2026-10-28",
    href: "/docs/labels",
    tint: "from-success/60 to-info/30",
  },
];

/** Your projects' latest work and what is new on DevStation (the updates page). */
export function UpdatesBody({
  projects,
  onOpen,
}: {
  projects: AppProject[];
  onOpen: (id: string) => void;
}) {
  const [tab, setTab] = useState<"updates" | "news">(projects.length ? "updates" : "news");
  const recent = [...projects].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 30);
  return (
    <div>
      <div className="flex">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: "updates", label: "Your projects" },
            { value: "news", label: "What's new" },
          ]}
        />
      </div>
      {tab === "updates" ? (
        recent.length === 0 ? (
          <p className="py-10 text-center text-[13.5px] text-muted-foreground">
            Nothing yet. When the agent finishes work on a project, it shows up here.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-border">
            {recent.map((p) => {
              const last = [...p.turns].reverse().find((t) => t.role === "assistant");
              return (
                <li key={p.id}>
                  <button onClick={() => onOpen(p.id)} className="w-full py-3.5 text-left">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="truncate text-[14.5px] font-medium text-foreground">
                        {p.name}
                      </span>
                      <span className="shrink-0 text-[11.5px] text-meta">{ago(p.updatedAt)}</span>
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-[13px] leading-5 text-muted-foreground">
                      {last
                        ? `${last.failed ? "Did not finish: " : ""}${plain(last.text)}`
                        : `${plural(Object.keys(p.files).length, "file")}, no conversation yet`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )
      ) : (
        <div className="mt-4 space-y-5">
          {NEWS.map((n) => (
            <a key={n.title} href={docsHref(n.href)} className="group block">
              <div
                className={cn(
                  "relative h-28 overflow-hidden rounded-2xl bg-gradient-to-br",
                  n.tint,
                )}
              >
                <div className="absolute inset-x-4 bottom-0 top-5 rounded-t-xl border border-white/20 bg-background/70 p-3 backdrop-blur">
                  <div className="h-2 w-16 rounded bg-foreground/30" />
                  <div className="mt-2 h-2 w-28 rounded bg-foreground/15" />
                  <div className="mt-1.5 h-2 w-24 rounded bg-foreground/15" />
                </div>
              </div>
              <p className="mt-3 flex items-center gap-2 text-[15.5px] font-semibold text-foreground">
                {n.title}
                <ExternalLink className="h-4 w-4 text-muted-foreground group-hover:text-foreground" />
              </p>
              <p className="mt-1 text-[13.5px] leading-6 text-muted-foreground">{n.body}</p>
              <p className="mt-1 text-[12px] text-meta">{ago(Date.parse(n.date))}</p>
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

/** Everything you can do with a project, as a list. */
export function ProjectSheet({
  project,
  fileCount,
  running,
  canPublish,
  hasRepo,
  canPullRequest,
  onShare,
  onPush,
  onPullRequest,
  onPublish,
  onDownload,
  onRemix,
  onRename,
  onDelete,
  onClose,
}: {
  project: AppProject;
  fileCount: number;
  running: boolean;
  canPublish: boolean;
  hasRepo: boolean;
  canPullRequest: boolean;
  onShare: () => void;
  onPush: () => void;
  onPullRequest: () => void;
  onPublish: () => void;
  onDownload: () => void;
  onRemix: () => void;
  onRename: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const act = (fn: () => void) => () => {
    onClose();
    fn();
  };
  return (
    <Modal onClose={onClose}>
      <p className="truncate px-2 text-[16.5px] font-semibold text-foreground">{project.name}</p>
      <p className="px-2 pb-2 text-[12px] text-meta">
        {plural(fileCount, "file")} · updated {ago(project.updatedAt)}
      </p>
      <SheetRow
        icon={Rocket}
        onClick={act(onPublish)}
        disabled={!canPublish || running}
        detail={project.liveUrl ? "Live" : undefined}
      >
        {project.liveUrl ? "Update the live app" : "Publish"}
      </SheetRow>
      <SheetRow icon={Users} onClick={act(onShare)}>
        Invite builders
      </SheetRow>
      <SheetRow icon={Github} onClick={act(onPush)} disabled={!fileCount || running}>
        Push to GitHub
      </SheetRow>
      {hasRepo && (
        <SheetRow
          icon={GitPullRequest}
          onClick={act(onPullRequest)}
          disabled={!canPullRequest || running}
        >
          Open a pull request
        </SheetRow>
      )}
      <SheetRow icon={Download} onClick={act(onDownload)} disabled={!fileCount}>
        Download as zip
      </SheetRow>
      <SheetRow icon={GitFork} onClick={act(onRemix)}>
        Remix into a copy
      </SheetRow>
      <SheetRow icon={Pencil} onClick={act(onRename)}>
        Rename
      </SheetRow>
      <div className="my-2 border-t border-border" />
      {confirming ? (
        <div className="mt-2 rounded-2xl border border-danger/40 bg-danger/5 p-3">
          <p className="text-[13px] leading-5 text-foreground">
            Delete {project.name}? It goes from every device you are signed in on, with its
            conversation and files. A copy on GitHub or a live app is not touched.
          </p>
          <div className="mt-3 flex justify-end gap-2">
            <button
              onClick={() => setConfirming(false)}
              className="rounded-full px-3.5 py-1.5 text-[12.5px] text-muted-foreground hover:bg-surface-2"
            >
              Keep it
            </button>
            <button
              onClick={act(onDelete)}
              className="rounded-full bg-danger px-3.5 py-1.5 text-[12.5px] font-medium text-white"
            >
              Delete
            </button>
          </div>
        </div>
      ) : (
        <SheetRow icon={Trash2} danger chevron={false} onClick={() => setConfirming(true)}>
          Delete project
        </SheetRow>
      )}
    </Modal>
  );
}
