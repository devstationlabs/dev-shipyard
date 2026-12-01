import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, type ComponentType } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Code2,
  Coins,
  Compass,
  Gem,
  GraduationCap,
  IdCard,
  LayoutTemplate,
  ListChecks,
  Sparkles,
  Store,
  Wand2,
} from "lucide-react";
import { LogoMark } from "@/components/shared/Logo";
import { WalletStep } from "@/components/web3/WalletStep";
import { WelcomeTerminal, WorkspaceShell, WorkspaceTab } from "@/components/learn/Workspace";
import { TUTORIALS } from "@/lib/tutorials/content";
import { useTutorialProgress } from "@/lib/tutorials/progress";
import { useNetworkPref } from "@/lib/active-chain";
import { qieTestnet } from "@/lib/chains";
import { STARTERS } from "@/lib/starters";
import { CODING_AGENT_URL, docsHref } from "@/lib/site-hosts";
import { cn } from "@/lib/utils";

// The console's front door (console.devstation.online/): a workspace laid out
// like an IDE. Tutorials in the side panel, a Home tab with every other way
// in, and a terminal underneath.

export const Route = createFileRoute("/learn/")({
  head: () => ({
    meta: [
      { title: "DevStation: learn, build and deploy on QIE" },
      {
        name: "description",
        content:
          "Guided tutorials for QIE: write a contract step by step with AI explanations and quick checks, then deploy it on QIE Testnet. Or start from a template, the editor, or an idea.",
      },
    ],
  }),
  component: Learn,
});

const STARTER_ICON: Record<string, ComponentType<{ className?: string }>> = {
  token: Coins,
  nft: Gem,
  membership: IdCard,
};

function Learn() {
  const { hydrated, hydrate, all } = useTutorialProgress();
  const setPreferred = useNetworkPref((s) => s.setPreferred);
  useEffect(() => hydrate(), [hydrate]);
  // Everything here starts on testnet: switch someone who never chose.
  useEffect(() => {
    try {
      if (localStorage.getItem("devstation-network-pref") === null) setPreferred(qieTestnet.id);
    } catch {
      /* the tutorials still deploy to testnet */
    }
  }, [setPreferred]);

  const doneOf = (id: string) => (hydrated ? (all[id]?.done.length ?? 0) : 0);
  const next = TUTORIALS.find((t) => doneOf(t.id) < t.steps.length) ?? TUTORIALS[0];

  return (
    <WorkspaceShell
      side={
        <>
          <div className="border-b border-border px-4 py-3">
            <p className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-foreground">
              <GraduationCap className="h-3.5 w-3.5 text-primary" /> Tutorials
            </p>
            <p className="mt-1 text-[12px] text-muted-foreground">
              Short lessons in the editor. Each step is checked; each tutorial ends with your
              contract live on QIE Testnet.
            </p>
          </div>
          <ul className="flex-1 space-y-2 p-3">
            {TUTORIALS.map((t) => {
              const done = doneOf(t.id);
              const finished = done >= t.steps.length;
              return (
                <li key={t.id}>
                  <Link
                    to="/learn/$tutorialId"
                    params={{ tutorialId: t.id }}
                    className="group block rounded border border-border bg-background/60 p-3 transition hover:border-primary/60"
                  >
                    <div className="flex items-start gap-2">
                      <span className="min-w-0 flex-1 font-mono text-[13px] font-semibold text-foreground group-hover:text-primary">
                        {t.title}
                      </span>
                      {finished && <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />}
                    </div>
                    <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                      {t.summary}
                    </p>
                    <div className="mt-2 flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-meta">
                      <span
                        className={cn(
                          "rounded border px-1.5 py-px",
                          t.level === "Beginner"
                            ? "border-success/40 text-success"
                            : "border-warning/40 text-warning",
                        )}
                      >
                        {t.level}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" /> {t.minutes} min
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <ListChecks className="h-3 w-3" /> {t.steps.length} steps
                      </span>
                    </div>
                    <div className="mt-2 h-1 overflow-hidden rounded bg-surface-2">
                      <div
                        className={cn("h-full rounded", finished ? "bg-success" : "bg-primary")}
                        style={{ width: `${(done / t.steps.length) * 100}%` }}
                      />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
          <p className="border-t border-border px-4 py-3 text-[11px] text-meta">
            Coming next: Sign in with QIE ID and taking payments with a QIE ID, once QIE&apos;s
            sign-in sandbox is available.
          </p>
        </>
      }
      tabs={<WorkspaceTab kind="home" label="Home" active />}
      bottom={<WelcomeTerminal />}
    >
      <div className="mx-auto max-w-5xl px-5 py-8 md:px-8">
        <div className="flex flex-wrap items-center gap-4">
          <LogoMark className="h-14 w-14" />
          <div className="min-w-0">
            <h1 className="font-mono text-2xl font-semibold tracking-tight text-foreground">
              Dev<span className="text-primary">Station</span>
            </h1>
            <p className="text-sm text-muted-foreground">
              Learn, build and deploy on QIE, from your first contract to a live app.
            </p>
          </div>
          <Link
            to="/learn/$tutorialId"
            params={{ tutorialId: next.id }}
            className="ml-auto inline-flex items-center gap-1.5 rounded bg-primary px-4 py-2 font-mono text-[12px] font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            {doneOf(next.id) > 0 ? "Continue" : "Start"}: {next.title}
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <WalletStep className="mt-6" />

        <div className="mt-8 grid gap-8 md:grid-cols-3">
          <HomeColumn title="Get started" hint="Filled in; press Deploy and it is live on testnet.">
            {STARTERS.map((s) => (
              <HomeLink
                key={s.id}
                to="/launchkit/deploy"
                search={{ template: s.templateId, starter: s.id }}
                icon={STARTER_ICON[s.id] ?? Sparkles}
                label={s.title}
                onClick={() => setPreferred(qieTestnet.id)}
              />
            ))}
          </HomeColumn>

          <HomeColumn title="Learn" hint="Step by step, with AI explanations.">
            {TUTORIALS.map((t) => (
              <HomeLink
                key={t.id}
                to="/learn/$tutorialId"
                params={{ tutorialId: t.id }}
                icon={doneOf(t.id) >= t.steps.length ? CheckCircle2 : GraduationCap}
                label={t.title}
              />
            ))}
            <HomeLink href={docsHref("/docs/quickstart")} icon={BookOpen} label="Docs" external />
          </HomeColumn>

          <HomeColumn title="Files" hint="Write your own, or start from someone else's.">
            <HomeLink to="/launchkit/editor" icon={Code2} label="New contract" />
            <HomeLink to="/launchkit/ai" icon={Sparkles} label="Ask the AI to write one" />
            <HomeLink to="/launchkit/deploy" icon={LayoutTemplate} label="Templates" />
            <HomeLink
              href={CODING_AGENT_URL}
              icon={Wand2}
              label="Build an app from an idea"
              external
            />
          </HomeColumn>
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border pt-4 font-mono text-[11px] text-meta">
          <span className="uppercase tracking-wider">Explore</span>
          <Link to="/explorer" className="inline-flex items-center gap-1 hover:text-primary">
            <Compass className="h-3 w-3" /> Explorer
          </Link>
          <Link
            to="/launchkit/marketplace"
            className="inline-flex items-center gap-1 hover:text-primary"
          >
            <Store className="h-3 w-3" /> Marketplace
          </Link>
          <Link to="/overview" className="inline-flex items-center gap-1 hover:text-primary">
            <ArrowRight className="h-3 w-3" /> Console overview
          </Link>
        </div>
      </div>
    </WorkspaceShell>
  );
}

function HomeColumn({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h2 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-foreground">
        {title}
      </h2>
      <p className="mt-0.5 text-[11px] text-meta">{hint}</p>
      <ul className="mt-3 space-y-1">{children}</ul>
    </div>
  );
}

function HomeLink({
  to,
  params,
  search,
  href,
  icon: Icon,
  label,
  external,
  onClick,
}: {
  to?: string;
  params?: Record<string, string>;
  search?: Record<string, string>;
  href?: string;
  icon: ComponentType<{ className?: string }>;
  label: string;
  external?: boolean;
  onClick?: () => void;
}) {
  const cls =
    "group flex items-center gap-2 rounded px-2 py-1.5 text-[13px] text-muted-foreground transition hover:bg-surface hover:text-foreground";
  const body = (
    <>
      <Icon className="h-4 w-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {external ? (
        <ArrowUpRight className="h-3 w-3 opacity-0 transition group-hover:opacity-100" />
      ) : (
        <ArrowRight className="h-3 w-3 opacity-0 transition group-hover:opacity-100" />
      )}
    </>
  );
  return (
    <li>
      {to ? (
        <Link
          to={to}
          params={params as never}
          search={search as never}
          className={cls}
          onClick={onClick}
        >
          {body}
        </Link>
      ) : (
        <a
          href={href}
          className={cls}
          {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        >
          {body}
        </a>
      )}
    </li>
  );
}
