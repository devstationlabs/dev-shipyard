import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Bell,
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
import { Dropdown, MenuItem, RoundButton } from "./primitives";
import { ProjectThumb, RemoteThumb, TemplateThumb } from "./ProjectThumb";
import {
  templateSnapshot,
  useCommunityTemplates,
  type CommunityTemplate,
} from "@/lib/coding-agent/community-templates";

// The first screen, laid out the way Base44 opens: a greeting, one big prompt,
// and underneath it your work as large cards with a picture of each app, with
// a Templates tab beside it. The menu, the bell and your workspace sit in the
// bar along the top.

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
    body: "Say what the app should do, in plain words, or start from a template.",
  },
  {
    title: "Watch it build",
    body: "The agent writes, runs and tests the code in its own sandbox, and shows the live preview.",
  },
  {
    title: "Publish",
    body: "Put it at its own address on DevStation, push it to GitHub, or list it on the showcase.",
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

  return (
    <div data-agent-home className="relative h-full overflow-y-auto">
      <header className="sticky top-0 z-20 grid grid-cols-[1fr_auto_1fr] items-center gap-2 bg-background/70 px-3 py-2.5 backdrop-blur-md sm:px-5">
        <div>
          <RoundButton
            onClick={onMenu}
            label="Menu"
            icon={Menu}
            className={cn("bg-transparent", sidebarShown && "lg:hidden")}
          />
        </div>
        <a
          href="/agent"
          className={cn("flex items-center gap-2", sidebarShown && "lg:invisible")}
          aria-label="DevStation Coding Agent"
        >
          <LogoMark className="h-7 w-7 sm:h-8 sm:w-8" />
          <span className="text-[18.5px] font-semibold tracking-tight text-foreground sm:text-[20.5px]">
            Dev<span className="text-primary">Station</span>
          </span>
        </a>
        <div className="flex items-center justify-end gap-2">
          <RoundButton
            onClick={onNews}
            label="Updates"
            icon={Bell}
            dot={newsDot}
            className="bg-transparent"
          />
          {account ? (
            <button
              onClick={onAccount}
              aria-label="Your account"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-primary/80 to-primary-hover text-[12.5px] font-semibold text-primary-foreground"
            >
              {initials(account)}
            </button>
          ) : (
            <button
              onClick={onSignIn}
              className="h-9 whitespace-nowrap rounded-full bg-foreground px-4 text-[13px] font-medium text-background hover:opacity-85"
            >
              Sign in
            </button>
          )}
        </div>
      </header>

      <section className="relative isolate">
        <div className="agent-grid -z-10" aria-hidden />
        <div className="agent-glow -z-10" aria-hidden />
        <div className="mx-auto w-full max-w-3xl px-4 pb-12 pt-[5vh] sm:px-6">
          <div className="flex justify-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface/60 px-3 py-1 font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground backdrop-blur">
              <span className="h-1.5 w-1.5 rounded-full bg-primary shadow-[0_0_8px_rgb(230_126_34/0.9)]" />
              Coding Agent
              <span className="text-meta">·</span>
              <span className="text-meta">apps and contracts on QIE</span>
            </span>
          </div>
          <h1
            className={cn(
              "mt-6 text-center text-[34px] font-semibold leading-[1.08] tracking-[-0.03em] text-foreground transition-opacity duration-500 sm:text-[50px]",
              hello ? "opacity-100" : "opacity-0",
            )}
          >
            {hello?.hello ?? "Hi there"}
            <span className="text-primary">{hello?.mark ?? "."}</span>
            <br />
            <span className="bg-gradient-to-b from-foreground to-foreground/55 bg-clip-text text-transparent">
              {hello?.ask ?? "What will you build next?"}
            </span>
          </h1>
          <p className="mx-auto mt-4 max-w-lg text-center text-[14px] leading-6 text-muted-foreground">
            Describe it. The agent writes the code in a sandbox of its own, runs it, and shows you
            the live app. Publish it to its own address when it is ready.
          </p>
          <div className="mt-8">{composer}</div>
          {below && <div className="mt-2">{below}</div>}
          {onSuggest && (
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => onSuggest(s.prompt)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface/50 px-3 py-1.5 text-[12.5px] text-muted-foreground backdrop-blur transition hover:border-primary/40 hover:text-foreground"
                >
                  <s.icon className="h-3.5 w-3.5 text-primary/90" />
                  {s.label}
                </button>
              ))}
            </div>
          )}
          {recent.length === 0 && (
            <ol className="mt-12 grid gap-3 sm:grid-cols-3">
              {STEPS.map((step, i) => (
                <li
                  key={step.title}
                  className="rounded-2xl border border-border bg-surface/50 p-4 backdrop-blur"
                >
                  <span className="font-mono text-[10.5px] text-primary">0{i + 1}</span>
                  <p className="mt-1.5 text-[13.5px] font-medium text-foreground">{step.title}</p>
                  <p className="mt-1 text-[12.5px] leading-5 text-muted-foreground">{step.body}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>

      <div className="sticky top-[60px] z-10 border-y border-border bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-4 py-2.5 sm:px-6">
          <span className="agent-label hidden sm:inline">Your work</span>
          <div className="inline-flex items-center rounded-full border border-border bg-surface/70 p-0.5">
            <TabButton active={tab === "recent"} onClick={() => onTab("recent")}>
              Recent
              {recent.length > 0 && (
                <span className="ml-1.5 font-mono text-[10.5px] text-meta">{recent.length}</span>
              )}
            </TabButton>
            <TabButton active={tab === "templates"} onClick={() => onTab("templates")}>
              Templates
            </TabButton>
          </div>
        </div>
      </div>

      <section className="mx-auto w-full max-w-6xl px-4 pb-16 pt-6 sm:px-6">
        {tab === "recent" ? (
          recent.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border bg-surface/30 px-6 py-14 text-center">
              <p className="text-[15.5px] font-medium text-foreground">Nothing here yet</p>
              <p className="mx-auto mt-1 max-w-sm text-[13.5px] leading-6 text-muted-foreground">
                Describe something above, or start from a template. Every project you start shows up
                here with a picture of the app.
              </p>
              <button
                onClick={() => onTab("templates")}
                className="mt-4 rounded-full border border-border px-4 py-2 text-[13.5px] text-foreground hover:border-primary/50"
              >
                Browse templates
              </button>
            </div>
          ) : (
            <div className="grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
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
          <div className="grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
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
        {footer && <div className="mt-12 flex justify-center">{footer}</div>}
      </section>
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
      className="group cursor-pointer rounded-2xl text-left outline-none focus-visible:ring-2 focus-visible:ring-primary"
      aria-label={`Open the ${name} template`}
    >
      <div className="relative overflow-hidden rounded-2xl border border-border bg-surface shadow-lg shadow-black/20 transition group-hover:-translate-y-0.5 group-hover:border-primary/40">
        {picture}
        {badge && (
          <span className="absolute left-2.5 top-2.5 rounded-full bg-background/90 px-2 py-0.5 text-[11.5px] font-medium text-foreground shadow-sm backdrop-blur">
            {badge}
          </span>
        )}
        <span className="absolute bottom-2.5 right-2.5 flex items-center gap-1 rounded-full bg-background/90 px-2.5 py-1 text-[12px] font-medium text-foreground opacity-0 shadow-sm backdrop-blur transition group-hover:opacity-100">
          Open <ArrowUpRight className="h-3 w-3" />
        </span>
      </div>
      <p className="mt-3 text-[14.5px] font-semibold text-foreground">{name}</p>
      {blurb && <p className="mt-0.5 text-[13px] leading-5 text-muted-foreground">{blurb}</p>}
    </div>
  );
}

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
        "inline-flex items-center rounded-full px-3.5 py-1.5 text-[13px] transition",
        active
          ? "bg-surface-2 font-medium text-foreground shadow-[0_0_0_1px_rgb(255_255_255/0.06)_inset]"
          : "text-muted-foreground hover:text-foreground",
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
    <div>
      <button
        onClick={onOpen}
        className="block w-full overflow-hidden rounded-2xl border border-border bg-surface shadow-lg shadow-black/20 transition hover:-translate-y-0.5 hover:border-primary/40"
      >
        <ProjectThumb project={project} />
      </button>
      <div className="mt-3 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-[15px] font-semibold text-foreground">
            <span className="truncate">{project.name}</span>
            {project.liveUrl && <Globe className="h-4 w-4 shrink-0 text-muted-foreground" />}
          </p>
          <p className="mt-0.5 truncate text-[12.5px] text-muted-foreground">
            {project.role === "builder" || project.shared
              ? "Shared with you"
              : project.source?.repo
                ? `from ${project.source.repo}`
                : "by you"}
          </p>
        </div>
        <Dropdown
          label="Project options"
          align="right"
          triggerClassName="rounded-full p-2 text-muted-foreground hover:bg-surface-2 hover:text-foreground"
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
      </div>
      <div className="mt-2 flex items-center justify-between">
        <p className="font-mono text-[11px] text-meta">
          {project.liveUrl ? <span className="text-success">● live</span> : <span>○ draft</span>}
          <span className="mx-1.5">·</span>
          {ago(project.updatedAt)}
        </p>
        <button
          onClick={onOpen}
          aria-label={`Open ${project.name}`}
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-[12.5px] font-medium text-foreground transition hover:border-primary/40 hover:bg-surface-2"
        >
          Open <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
