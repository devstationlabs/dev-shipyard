import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Code2,
  Gem,
  IdCard,
  Coins,
  Sparkles,
  Wand2,
} from "lucide-react";
import { WalletStep } from "@/components/web3/WalletStep";
import { useNetworkPref } from "@/lib/active-chain";
import { qieTestnet } from "@/lib/chains";
import { useConsoleMode } from "@/lib/console-mode";
import { STARTERS } from "@/lib/starters";
import { CODING_AGENT_URL } from "@/lib/site-hosts";
import { cn } from "@/lib/utils";

// The console's first screen: one question and a handful of ways in, rather
// than a twelve-item developer console. Everything here starts on QIE Testnet,
// where nothing has real value, so trying things costs nothing.

export const Route = createFileRoute("/start")({
  head: () => ({
    meta: [
      { title: "Start building on QIE: DevStation" },
      {
        name: "description",
        content:
          "Pick a starter, follow a guide, build an app from an idea or write a contract. Free on QIE Testnet, nothing to install.",
      },
    ],
  }),
  component: Start,
});

const STARTER_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  token: Coins,
  nft: Gem,
  membership: IdCard,
};

function Start() {
  const navigate = useNavigate();
  const setMode = useConsoleMode((s) => s.setMode);
  const setPreferred = useNetworkPref((s) => s.setPreferred);

  // The page promises testnet: someone who has never picked a network gets
  // QIE Testnet rather than the console's mainnet default. A choice they
  // already made is left alone.
  useEffect(() => {
    try {
      if (localStorage.getItem("devstation-network-pref") === null) setPreferred(qieTestnet.id);
    } catch {
      /* storage blocked: the starters still switch to testnet when clicked */
    }
  }, [setPreferred]);

  return (
    <div className="mx-auto max-w-4xl px-5 py-10 md:px-8 md:py-14">
      <p className="font-mono text-[10.5px] uppercase tracking-wider text-meta">
        DevStation · built for QIE
      </p>
      <h1 className="mt-2 font-mono text-2xl font-semibold text-foreground md:text-3xl">
        What do you want to do?
      </h1>
      <p className="mt-2 font-mono text-xs text-meta">Free on QIE Testnet</p>

      <WalletStep />

      <section className="mt-10" aria-labelledby="starters">
        <h2 id="starters" className="font-mono text-sm font-semibold text-foreground">
          Try a starter
        </h2>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {STARTERS.map((s) => {
            const Icon = STARTER_ICON[s.id] ?? Sparkles;
            return (
              <Link
                key={s.id}
                to="/launchkit/deploy"
                search={{ template: s.templateId, starter: s.id }}
                onClick={() => setPreferred(qieTestnet.id)}
                className="group flex flex-col rounded border border-border bg-surface p-4 transition hover:border-primary/60 hover:bg-surface-2"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded bg-primary/10 text-primary">
                  <Icon className="h-4 w-4" />
                </span>
                <span className="mt-3 font-mono text-sm font-semibold text-foreground">
                  {s.title}
                </span>
                <span
                  className="mt-1 line-clamp-1 flex-1 text-xs text-muted-foreground"
                  title={s.blurb}
                >
                  {s.blurb}
                </span>
                <span className="mt-3 inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold text-primary">
                  Deploy
                  <ArrowRight className="h-3 w-3 transition group-hover:translate-x-0.5" />
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      <section className="mt-10" aria-labelledby="ways">
        <h2 id="ways" className="font-mono text-sm font-semibold text-foreground">
          Or start another way
        </h2>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <Way
            to="/learn"
            icon={BookOpen}
            title="Follow a tutorial"
            body="Step by step, about 10 minutes"
            cta="Tutorials"
          />
          <Way
            href={CODING_AGENT_URL}
            icon={Wand2}
            title="Build an app from an idea"
            body="Describe it, Roots builds it"
            cta="Open Roots"
            external
          />
          <Way
            to="/launchkit/editor"
            icon={Code2}
            title="Write a contract"
            body="Solidity editor in your browser"
            cta="Editor"
            extra={
              <Link
                to="/launchkit/ai"
                className="mt-2 inline-flex items-center gap-1 font-mono text-[10.5px] text-muted-foreground hover:text-primary"
              >
                <Sparkles className="h-3 w-3" /> or ask the AI
              </Link>
            }
          />
        </div>
      </section>

      <div className="mt-12 flex justify-end border-t border-border pt-6">
        <button
          onClick={() => {
            setMode("full");
            void navigate({ to: "/overview" });
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded border border-border px-3 py-1.5 font-mono text-[10.5px] text-foreground hover:border-primary hover:text-primary"
        >
          Full console <ArrowRight className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}

function Way({
  to,
  href,
  icon: Icon,
  title,
  body,
  cta,
  external,
  extra,
}: {
  to?: string;
  href?: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  body: string;
  cta: string;
  external?: boolean;
  extra?: React.ReactNode;
}) {
  const inner = (
    <>
      <span className="flex h-8 w-8 items-center justify-center rounded bg-surface-2 text-foreground">
        <Icon className="h-4 w-4" />
      </span>
      <span className="mt-3 font-mono text-sm font-semibold text-foreground">{title}</span>
      <span className="mt-1 line-clamp-1 flex-1 text-xs text-muted-foreground" title={body}>
        {body}
      </span>
      <span className="mt-3 inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold text-primary">
        {cta}
        {external ? <ArrowUpRight className="h-3 w-3" /> : <ArrowRight className="h-3 w-3" />}
      </span>
    </>
  );
  const box =
    "group flex flex-col rounded border border-border bg-surface p-4 transition hover:border-primary/60 hover:bg-surface-2";
  return (
    <div className="flex flex-col">
      {to ? (
        <Link to={to} className={cn(box, "flex-1")}>
          {inner}
        </Link>
      ) : (
        <a
          href={href}
          className={cn(box, "flex-1")}
          {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        >
          {inner}
        </a>
      )}
      {extra}
    </div>
  );
}
