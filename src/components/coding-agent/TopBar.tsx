import {
  Activity,
  Code2,
  Ellipsis,
  Eye,
  LoaderCircle,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Rocket,
  Users,
} from "lucide-react";
import type { AppProject } from "@/lib/coding-agent/projects";
import { cn } from "@/lib/utils";
import { RoundButton, Segmented, ghostButton, primaryButton } from "./primitives";

export type View = "preview" | "code" | "activity";

/** Beside the mode and model on a phone: opens the app's preview full screen. */
export function PreviewButton({ onClick, building }: { onClick: () => void; building?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Open the preview"
      className="relative ml-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border px-3 text-[12px] text-foreground/90 transition hover:border-primary/40 hover:text-foreground"
    >
      <Eye className="h-3.5 w-3.5" />
      Preview
      {building && (
        <span className="absolute -right-0.5 -top-0.5 h-2 w-2 animate-pulse rounded-full bg-primary" />
      )}
    </button>
  );
}

/** Above a full-screen preview on a phone: a slim bar back to the
 *  conversation, so nothing floats over the app being tried. */
export function BackToChatButton({ onClick, title }: { onClick: () => void; title?: string }) {
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-border bg-background px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center gap-2 rounded-full bg-foreground px-4 py-2 text-[13.5px] font-medium text-background transition hover:opacity-90"
      >
        <MessageIcon className="h-4 w-4 [&_path]:fill-current" />
        Edit with chat
      </button>
      {title && <span className="min-w-0 truncate text-[13px] text-muted-foreground">{title}</span>}
    </div>
  );
}

// The bar across a project. Round buttons at either end, as in both apps: the
// menu on the left, the project's options on the right, Publish beside them.
// On a larger screen it also carries Base44's Preview / Code switch; on a
// phone that job moves to the tab bar at the bottom.

export function TopBar({
  project,
  mobile,
  view,
  onView,
  fileCount,
  running,
  building,
  shared,
  canPublish,
  chatOpen,
  onToggleChat,
  onMenu,
  sidebarShown = false,
  onMore,
  onShare,
  onPublish,
}: {
  project: AppProject;
  mobile: boolean;
  view: View;
  onView: (v: View) => void;
  fileCount: number;
  running: boolean;
  building: boolean;
  shared: boolean;
  canPublish: boolean;
  chatOpen: boolean;
  onToggleChat: () => void;
  onMenu: () => void;
  /** The sidebar is beside the page (a wide screen): no menu button there. */
  sidebarShown?: boolean;
  onMore: () => void;
  onShare: () => void;
  onPublish: () => void;
}) {
  const subtitle = running
    ? "Agent working…"
    : project.source?.repo
      ? `${project.source.repo}${project.source.ref ? ` @ ${project.source.ref}` : ""}`
      : `${fileCount} file${fileCount === 1 ? "" : "s"}${shared ? " · shared" : ""}`;

  if (mobile) {
    return (
      <div className="flex shrink-0 items-center gap-2 border-b border-border bg-background px-3 pb-3 pt-[max(1rem,env(safe-area-inset-top))]">
        <RoundButton onClick={onMenu} label="Menu" icon={Menu} />
        <div className="min-w-0 flex-1 text-center">
          <p className="truncate text-[14.5px] font-semibold text-foreground">{project.name}</p>
          <p
            className={cn(
              "truncate text-[11px]",
              running ? "text-primary" : "text-muted-foreground",
            )}
          >
            {subtitle}
          </p>
        </div>
        <RoundButton onClick={onMore} label="Project options" icon={Ellipsis} />
        <button
          onClick={onPublish}
          disabled={!canPublish || running}
          aria-label={project.liveUrl ? "Update the live app" : "Publish"}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-40"
        >
          <Rocket className="h-[18px] w-[18px]" />
        </button>
      </div>
    );
  }

  return (
    <div className="agent-glass relative z-10 flex h-14 shrink-0 items-center gap-2 border-b border-border px-3">
      <RoundButton
        onClick={onMenu}
        label="Menu"
        icon={Menu}
        className={cn(sidebarShown && "lg:hidden")}
      />
      <button
        onClick={onToggleChat}
        title={chatOpen ? "Hide the chat" : "Show the chat"}
        aria-label={chatOpen ? "Hide the chat" : "Show the chat"}
        className={cn(ghostButton, "h-9 w-9 px-0")}
      >
        {chatOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
      </button>
      <div className="flex min-w-0 max-w-[20rem] items-center gap-2.5">
        <span
          aria-hidden
          className={cn(
            "h-2 w-2 shrink-0 rounded-full",
            running
              ? "animate-pulse bg-primary shadow-[0_0_10px_rgb(230_126_34/0.8)]"
              : project.liveUrl
                ? "bg-success"
                : "bg-meta/60",
          )}
        />
        <div className="min-w-0">
          <p className="truncate text-[13.5px] font-semibold leading-5 text-foreground">
            {project.name}
          </p>
          <p
            className={cn(
              "truncate font-mono text-[10.5px] leading-4",
              running ? "text-primary" : "text-meta",
            )}
          >
            {subtitle}
          </p>
        </div>
      </div>

      <div className="flex flex-1 justify-center">
        <Segmented
          value={view}
          onChange={onView}
          options={[
            {
              value: "preview",
              label: "Preview",
              icon: Eye,
              badge: building ? (
                <LoaderCircle className="h-3 w-3 animate-spin text-primary" />
              ) : undefined,
            },
            { value: "code", label: `Code${fileCount ? ` · ${fileCount}` : ""}`, icon: Code2 },
            {
              value: "activity",
              label: "Activity",
              icon: Activity,
              badge: running ? (
                <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-label="working" />
              ) : undefined,
            },
          ]}
        />
      </div>

      <button onClick={onShare} className={cn(ghostButton, "h-9")} title="Invite builders">
        <Users className="h-4 w-4" />
        <span className="hidden xl:inline">Share</span>
      </button>
      <RoundButton onClick={onMore} label="Project options" icon={Ellipsis} />
      <button
        onClick={onPublish}
        disabled={!canPublish || running}
        className={cn(primaryButton, "ml-1 h-9 px-4 text-[13px]")}
        title={canPublish ? "Publish" : "There is no built web page to publish yet"}
      >
        <Rocket className="h-3.5 w-3.5" />
        {project.liveUrl ? "Update" : "Publish"}
      </button>
    </div>
  );
}

/** The phone's tab bar, Muse-style: icons only, the current one solid. */
export function TabBar({
  pane,
  onPane,
  onMore,
  running,
}: {
  pane: "chat" | View;
  onPane: (p: "chat" | View) => void;
  onMore: () => void;
  running: boolean;
}) {
  const items: {
    id: "chat" | View;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    // The preview opens from its button beside the composer (PreviewButton),
    // full screen, and closes back to the chat; the code opens from a reply's
    // changed files. Neither needs a tab.
    { id: "chat", label: "Chat", icon: MessageIcon },
    { id: "activity", label: "Activity", icon: Activity },
  ];
  return (
    <nav className="flex shrink-0 items-center justify-around border-t border-border bg-background px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2">
      {items.map((it) => {
        const active = pane === it.id;
        const Icon = it.icon;
        const busy = it.id === "chat" && running && !active;
        return (
          <button
            key={it.id}
            onClick={() => onPane(it.id)}
            aria-label={it.label}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex h-11 w-14 flex-col items-center justify-center gap-0.5 rounded-2xl transition",
              active ? "text-foreground" : "text-meta hover:text-muted-foreground",
            )}
          >
            <Icon
              className={cn("h-6 w-6", active && it.id === "chat" && "[&_path]:fill-current")}
            />
            <span className="text-[9.5px]">{it.label}</span>
            {busy && <span className="absolute right-3 top-1 h-2 w-2 rounded-full bg-primary" />}
          </button>
        );
      })}
      <button
        onClick={onMore}
        aria-label="More"
        className="flex h-11 w-14 flex-col items-center justify-center gap-0.5 rounded-2xl text-meta hover:text-muted-foreground"
      >
        <Menu className="h-6 w-6" />
        <span className="text-[9.5px]">More</span>
      </button>
    </nav>
  );
}

/** A speech bubble that can be drawn solid when its tab is open. */
function MessageIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      className={className}
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
    </svg>
  );
}
