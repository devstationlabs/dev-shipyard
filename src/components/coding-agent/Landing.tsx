import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Bell,
  ChevronRight,
  Coins,
  Ellipsis,
  Globe,
  Layers,
  LayoutTemplate,
  Menu,
  Sparkles,
} from "lucide-react";
import { LogoMark } from "@/components/shared/Logo";
import { firstName, initials, useAuth } from "@/hooks/useAuth";
import type { AppProject } from "@/lib/coding-agent/projects";
import { APP_TEMPLATES, type AppTemplate } from "@/lib/coding-agent/app-templates";
import { ago } from "@/lib/coding-agent/steps";
import { greeting } from "@/lib/coding-agent/greeting";
import { cn } from "@/lib/utils";
import { Dropdown, MenuItem, RoundButton, primaryButton, secondaryButton } from "./primitives";
import { ProjectThumb, RemoteThumb, TemplateThumb } from "./ProjectThumb";
import {
  templateSnapshot,
  useCommunityTemplates,
  type CommunityTemplate,
} from "@/lib/coding-agent/community-templates";

// The first screen, after the Agent Kit template: a bracketed tagline, a large
// two-tone heading (the greeting, then the question in grey), one prompt in a
// framed card with ready-made asks as chips, the three steps for a first
// visit, and your work as large cards with a picture of each app, with the
// templates beside it.

export type HomeTab = "recent" | "templates";

/** Ready-made asks under the box, one tap to fill it. */
const SUGGESTIONS: { label: string; prompt: string; icon: typeof Coins }[] = [
  {
    label: "Token dashboard",
    icon: Coins,
    prompt:
      "Build a dashboard for an ERC-20 token on QIE: its supply, the top holders and recent transfers, read from the chain.",
  },
  {
    label: "NFT mint page",
    icon: Sparkles,
    prompt:
      "Build an NFT mint page with a Solidity contract for QIE: connect a wallet, show the price and how many are left, and mint.",
  },
  {
    label: "Landing page",
    icon: LayoutTemplate,
    prompt:
      "Build a one-page landing site for a new product, with a hero, three features, pricing and an email waitlist form.",
  },
  {
    label: "Staking app",
    icon: Layers,
    prompt:
      "Build a staking app: a Solidity contract that pays rewards over time, its tests, and a page to stake, see rewards and withdraw.",
  },
];

/** How it works, shown until the first project. */
const STEPS = [
  {
    title: "Describe it",
    body: "You set the direction, in plain words, or start from a template.",
  },
  {
    title: "Let your agent build",
    body: "It writes, runs and tests the code in its own sandbox, with the live preview beside it.",
  },
  {
    title: "Publish",
    body: "Live at its own address on DevStation, pushed to GitHub, or listed on the showcase.",
  },
];

export function Landing({
  composer,
  below,
  projects,
  tab,
  onTab,
  onOpen,
  onRemix,
  onDelete,
  onTemplate,
  onCommunityTemplate,
  onMenu,
  onNews,
  onAccount,
  onSignIn,
  newsDot,
  footer,
  sidebarShown = false,
  onSuggest,
}: {
  composer: ReactNode;
  below?: ReactNode;
  projects: AppProject[];
  tab: HomeTab;
  onTab: (t: HomeTab) => void;
  onOpen: (id: string) => void;
  onRemix: (id: string) => void;
  onDelete: (id: string) => void;
  onTemplate: (t: AppTemplate) => void;
  onCommunityTemplate: (t: CommunityTemplate) => void;
  onMenu: () => void;
  onNews: () => void;
  onAccount: () => void;
  onSignIn: () => void;
  newsDot?: boolean;
  footer?: ReactNode;
  /** The sidebar is beside the page (a wide screen): it has the menu and logo. */
  sidebarShown?: boolean;
  /** Put a ready-made ask in the box. */
  onSuggest?: (prompt: string) => void;
}) {
  const account = useAuth((s) => s.account);
  const recent = [...projects].sort((a, b) => b.updatedAt - a.updatedAt);
  // Chosen in the browser, once per visit: the time of day is the visitor's,
  // and the server cannot know it (nor who is signed in).
  const [roll, setRoll] = useState<number | null>(null);
  useEffect(() => setRoll(Math.random()), []);
  const name = firstName(account);
  const hello = useMemo(
    () =>
      roll === null ? null : greeting(name, new Date(), { returning: projects.length > 0, roll }),
    // Picked again when the name arrives, not on every project change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roll, name],
  );
  const community = useCommunityTemplates();

  const goTemplates = () => {
    onTab("templates");
    document.getElementById("agent-work")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div data-agent-home className="relative h-full overflow-y-auto">
      <header className="sticky top-0 z-20 border-b border-border bg-background">
        <div className="flex h-[60px] items-center gap-3 px-4 sm:px-6">
          <RoundButton
            onClick={onMenu}
            label="Menu"
            icon={Menu}
            className={cn(sidebarShown && "lg:hidden")}
          />
          <a
            href="/agent"
            className={cn("flex items-center gap-2.5", sidebarShown && "lg:hidden")}
            aria-label="DevStation Coding Agent"
          >
            <LogoMark className="h-6 w-6" />
            <span className="text-[16px] font-medium text-foreground">Coding Agent</span>
          </a>
          <div className="ml-auto flex items-center gap-2">
            <RoundButton onClick={onNews} label="Updates" icon={Bell} dot={newsDot} />
            {account ? (
              <button
                onClick={onAccount}
                aria-label="Your account"
                className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-foreground text-[12.5px] font-medium text-background"
              >
                {initials(account)}
              </button>
            ) : (
              <button onClick={onSignIn} className={cn(primaryButton, "h-9 px-4")}>
                Sign in <ChevronRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </header>

      <section className="mx-auto w-full max-w-[1180px] px-4 pb-16 pt-12 sm:px-6 sm:pt-20 lg:px-10">
        <p className="agent-tagline">Coding Agent, built on QIE</p>
        <h1
          className={cn(
            "agent-display mt-5 max-w-4xl text-[40px] transition-opacity duration-500 sm:text-[56px] lg:text-[68px]",
            hello ? "opacity-100" : "opacity-0",
          )}
        >
          {hello?.hello ?? "Hi there"}
          {hello?.mark ?? "."}{" "}
          <span className="text-meta">{hello?.ask ?? "What will you build next?"}</span>
        </h1>
        <div className="mt-6 flex flex-wrap items-end justify-between gap-x-10 gap-y-3">
          <p className="max-w-xl text-[15.5px] leading-[1.6] text-muted-foreground sm:text-[16px]">
            Describe it, and the agent writes the code in a sandbox of its own, runs it and shows
            you the live app. Publish it to its own address when it is ready.
          </p>
          <button
            onClick={goTemplates}
            className="inline-flex items-center gap-1 text-[15px] font-medium text-muted-foreground transition hover:text-foreground"
          >
            Start from a template <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-10 rounded-[24px] border border-border bg-surface p-2 sm:p-3">
          {composer}
          {onSuggest && (
            <div className="flex flex-wrap items-center gap-2 px-2 pb-1 pt-3">
              <span className="agent-label mr-1">Try</span>
              {SUGGESTIONS.map((sg) => (
                <button
                  key={sg.label}
                  type="button"
                  onClick={() => onSuggest(sg.prompt)}
                  className="agent-chip"
                >
                  <sg.icon className="h-3.5 w-3.5" />
                  {sg.label}
                </button>
              ))}
            </div>
          )}
        </div>
        {below && <div className="mt-3">{below}</div>}
      </section>

      {recent.length === 0 && (
        <section className="border-t border-border">
          <div className="mx-auto w-full max-w-[1180px] px-4 py-16 sm:px-6 lg:px-10">
            <div className="flex flex-wrap items-end justify-between gap-6">
              <h2 className="agent-display max-w-2xl text-[32px] sm:text-[44px]">
                You bring the idea &amp; let your agent build
              </h2>
              <p className="max-w-sm text-[15px] leading-[1.6] text-muted-foreground">
                Say what you want. The agent writes it, runs it and tests it, then puts it live for
                you.
              </p>
            </div>
            <ol className="mt-10 grid gap-2 md:grid-cols-3">
              {STEPS.map((step, i) => (
                <li key={step.title} className="flex flex-col rounded-2xl bg-surface p-5 sm:p-6">
                  <p className="text-[14px] text-foreground">
                    0{i + 1} / {step.title}
                  </p>
                  <div className="mt-5 flex-1 rounded-xl bg-background p-3 sm:p-4">
                    <StepArt step={i} />
                  </div>
                  <p className="mt-5 text-[14px] leading-6 text-muted-foreground">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>
      )}

      <section id="agent-work" className="scroll-mt-[60px] border-t border-border">
        <div className="mx-auto w-full max-w-[1180px] px-4 pb-20 pt-14 sm:px-6 lg:px-10">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="agent-tagline">Your work</p>
              <h2 className="agent-display mt-3 text-[30px] sm:text-[40px]">
                {tab === "recent" ? "Projects" : "Templates"}
              </h2>
            </div>
            <div className="inline-flex items-center gap-0.5 rounded-[10px] border border-border bg-surface p-0.5">
              <TabButton active={tab === "recent"} onClick={() => onTab("recent")}>
                Projects
                {recent.length > 0 && (
                  <span className="ml-1.5 font-mono text-[11px] text-meta">{recent.length}</span>
                )}
              </TabButton>
              <TabButton active={tab === "templates"} onClick={() => onTab("templates")}>
                Templates
              </TabButton>
            </div>
          </div>

          <div className="mt-8">
            {tab === "recent" ? (
              recent.length === 0 ? (
                <div className="rounded-[24px] border border-border bg-surface px-6 py-14 text-center">
                  <p className="agent-display text-[24px]">Nothing here yet</p>
                  <p className="mx-auto mt-2 max-w-sm text-[14.5px] leading-6 text-muted-foreground">
                    Describe something above, or start from a template. Every project you start
                    shows up here with a picture of the app.
                  </p>
                  <button
                    onClick={() => onTab("templates")}
                    className={cn(primaryButton, "mt-6 h-10 px-4")}
                  >
                    Browse templates <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {recent.map((p) => (
                    <ProjectCard
                      key={p.id}
                      project={p}
                      onOpen={() => onOpen(p.id)}
                      onRemix={() => onRemix(p.id)}
                      onDelete={() => onDelete(p.id)}
                    />
                  ))}
                </div>
              )
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {community.map((t) => (
                  <TemplateCard
                    key={t.id}
                    name={t.name}
                    blurb={t.blurb}
                    badge="Community"
                    onOpen={() => onCommunityTemplate(t)}
                    picture={
                      <RemoteThumb
                        name={t.name}
                        cacheKey={`${t.id}:${t.version}`}
                        load={() => templateSnapshot(t)}
                      />
                    }
                  />
                ))}
                {APP_TEMPLATES.map((t) => (
                  <TemplateCard
                    key={t.id}
                    name={t.name}
                    blurb={t.blurb}
                    onOpen={() => onTemplate(t)}
                    picture={<TemplateThumb template={t} />}
                  />
                ))}
              </div>
            )}
          </div>
          {footer && <div className="mt-12 flex justify-center">{footer}</div>}
        </div>
      </section>
    </div>
  );
}

/** The small picture in each "how it works" card, drawn from the app's own
 *  parts: the brief, the agent's work, the published address. */
function StepArt({ step }: { step: number }) {
  if (step === 0) {
    return (
      <div className="space-y-1.5">
        {[
          ["Build", "A staking app"],
          ["For", "QIE holders"],
          ["Feel", "Clean, dark"],
        ].map(([k, v]) => (
          <div
            key={k}
            className="flex items-center justify-between rounded-lg bg-surface px-3 py-2.5 text-[13px]"
          >
            <span className="text-muted-foreground">{k}</span>
            <span className="text-foreground">{v}</span>
          </div>
        ))}
      </div>
    );
  }
  if (step === 1) {
    return (
      <div className="space-y-2 font-mono text-[12px]">
        {[
          ["contracts/Staking.sol", "written"],
          ["test/Staking.t.sol", "4 passed"],
          ["src/App.tsx", "written"],
        ].map(([f, st]) => (
          <div key={f} className="flex items-center justify-between gap-2">
            <span className="truncate text-muted-foreground">{f}</span>
            <span className="shrink-0 text-foreground">{st}</span>
          </div>
        ))}
        <div className="flex items-center gap-2 pt-1 text-primary">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" /> Building the
          preview
        </div>
      </div>
    );
  }
  return (
    <div>
      <div className="flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 rounded-full bg-meta" />
        <span className="h-1.5 w-1.5 rounded-full bg-meta" />
        <span className="h-1.5 w-1.5 rounded-full bg-meta" />
        <span className="ml-2 truncate font-mono text-[11.5px] text-muted-foreground">
          staking.devstation.online
        </span>
      </div>
      <div className="mt-3 h-2.5 w-3/4 rounded-full bg-foreground" />
      <div className="mt-2 h-1.5 w-1/2 rounded-full bg-surface-2" />
      <div className="mt-3 flex gap-2">
        <div className="h-14 flex-1 rounded-md bg-surface" />
        <div className="flex flex-1 flex-col justify-end gap-1.5">
          <div className="h-1.5 rounded-full bg-surface-2" />
          <div className="h-4 w-14 rounded bg-foreground" />
        </div>
      </div>
    </div>
  );
}

function TemplateCard({
  name,
  blurb,
  badge,
  picture,
  onOpen,
}: {
  name: string;
  blurb: string;
  badge?: string;
  picture: ReactNode;
  onOpen: () => void;
}) {
  return (
    // A card, not a <button>: its picture is a live frame, which may not sit
    // inside a button.
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      className={cn(
        card,
        "group cursor-pointer text-left outline-none focus-visible:ring-2 focus-visible:ring-foreground/40",
      )}
      aria-label={`Open the ${name} template`}
    >
      <div className="relative overflow-hidden rounded-2xl border border-border bg-background">
        {picture}
        {badge && (
          <span className="absolute left-2.5 top-2.5 rounded-md bg-background/90 px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.02em] text-foreground">
            {badge}
          </span>
        )}
      </div>
      <div className="flex items-end gap-3 px-2 pb-1 pt-4">
        <div className="min-w-0 flex-1">
          <p className="agent-display truncate text-[22px]">{name}</p>
          {blurb && (
            <p className="mt-1 line-clamp-2 text-[13.5px] leading-5 text-muted-foreground">
              {blurb}
            </p>
          )}
        </div>
        <span className={cn(secondaryButton, "h-10 shrink-0 px-3.5")}>
          Use <ChevronRight className="h-3.5 w-3.5" />
        </span>
      </div>
    </div>
  );
}

/** The template's large card: a filled surface with 24px corners. */
const card =
  "rounded-[24px] border border-border bg-surface p-2.5 transition hover:border-[var(--surface-3)]";

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex items-center rounded-lg px-3.5 py-1.5 text-[13px] transition",
        active ? "bg-surface-2 text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function ProjectCard({
  project,
  onOpen,
  onRemix,
  onDelete,
}: {
  project: AppProject;
  onOpen: () => void;
  onRemix: () => void;
  onDelete: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <div className={card}>
      <button
        onClick={onOpen}
        aria-label={`Open ${project.name}`}
        className="block w-full overflow-hidden rounded-2xl border border-border bg-background"
      >
        <ProjectThumb project={project} />
      </button>
      <div className="flex items-end gap-2 px-2 pb-1 pt-4">
        <div className="min-w-0 flex-1">
          <p className="agent-display flex items-center gap-2 text-[22px]">
            <span className="truncate">{project.name}</span>
            {project.liveUrl && <Globe className="h-4 w-4 shrink-0 text-muted-foreground" />}
          </p>
          <p className="mt-1.5 truncate font-mono text-[11.5px] text-meta">
            {project.liveUrl ? <span className="text-success">LIVE</span> : <span>DRAFT</span>}
            <span className="mx-1.5">·</span>
            {ago(project.updatedAt)}
            <span className="mx-1.5">·</span>
            {project.role === "builder" || project.shared
              ? "shared with you"
              : project.source?.repo
                ? project.source.repo
                : "by you"}
          </p>
        </div>
        <Dropdown
          label="Project options"
          align="right"
          up
          triggerClassName="flex h-10 w-10 items-center justify-center rounded-[10px] text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
          trigger={() => <Ellipsis className="h-5 w-5" />}
        >
          {(close) => (
            <>
              <MenuItem
                onClick={() => {
                  close();
                  onOpen();
                }}
              >
                Open
              </MenuItem>
              <MenuItem
                onClick={() => {
                  close();
                  onRemix();
                }}
              >
                Remix into a copy
              </MenuItem>
              <MenuItem
                danger
                onClick={() => {
                  if (!confirm) return setConfirm(true);
                  close();
                  onDelete();
                }}
              >
                {confirm ? "Tap again to delete" : "Delete"}
              </MenuItem>
            </>
          )}
        </Dropdown>
        <button onClick={onOpen} className={cn(secondaryButton, "h-10 shrink-0 px-3.5")}>
          Open <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
