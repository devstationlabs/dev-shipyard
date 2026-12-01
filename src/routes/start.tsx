import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useAccount, useBalance } from "wagmi";
import { formatEther } from "viem";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  Code2,
  Gem,
  IdCard,
  Coins,
  Sparkles,
  Wand2,
  Wallet,
} from "lucide-react";
import { InstantWallet } from "@/components/web3/InstantWallet";
import { ConnectModal } from "@/components/web3/ConnectModal";
import { WalletText } from "@/components/builder/BuilderName";
import { useNetworkPref } from "@/lib/active-chain";
import { qieTestnet } from "@/lib/chains";
import { useConsoleMode } from "@/lib/console-mode";
import { STARTERS } from "@/lib/starters";
import { CODING_AGENT_URL, docsHref } from "@/lib/site-hosts";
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
      <p className="font-mono text-[11px] uppercase tracking-wider text-meta">
        DevStation · built for QIE
      </p>
      <h1 className="mt-2 font-mono text-2xl font-semibold text-foreground md:text-3xl">
        What do you want to do?
      </h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        Everything here starts on QIE Testnet: free, nothing to install, and nothing you do can cost
        real money. Move to mainnet whenever you are ready.
      </p>

      <WalletStep />

      <section className="mt-10" aria-labelledby="starters">
        <h2 id="starters" className="font-mono text-sm font-semibold text-foreground">
          Try a starter
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Everything is filled in. Check it, press Deploy, and it is live on QIE Testnet.
        </p>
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
                <span className="mt-1 flex-1 text-xs leading-relaxed text-muted-foreground">
                  {s.blurb}
                </span>
                <span className="mt-3 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-primary">
                  Deploy on testnet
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
            href={docsHref("/docs/quickstart")}
            icon={BookOpen}
            title="Follow a guide"
            body="Deploy your first contract step by step, with every screen explained. About 5 minutes."
            cta="Open the guide"
          />
          <Way
            href={CODING_AGENT_URL}
            icon={Wand2}
            title="Build an app from an idea"
            body="Describe it in plain English. Roots writes the contract and the website and puts it online."
            cta="Open Roots"
            external
          />
          <Way
            to="/launchkit/editor"
            icon={Code2}
            title="Write or paste a contract"
            body="A Solidity editor that compiles in your browser and deploys in one step."
            cta="Open the editor"
            extra={
              <Link
                to="/launchkit/ai"
                className="mt-2 inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground hover:text-primary"
              >
                <Sparkles className="h-3 w-3" /> or ask the AI to write one
              </Link>
            }
          />
        </div>
      </section>

      <div className="mt-12 flex flex-col items-start gap-2 border-t border-border pt-6 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground">
          Know your way around? The full console has the explorer, Routebook, the marketplace and
          every tool.
        </p>
        <button
          onClick={() => {
            setMode("full");
            void navigate({ to: "/overview" });
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded border border-border px-3 py-1.5 font-mono text-[11px] text-foreground hover:border-primary hover:text-primary"
        >
          Open the full console <ArrowRight className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}

/** The wallet, first: one click for a funded test wallet, or what is connected. */
function WalletStep() {
  const { address, isConnected } = useAccount();
  const [mounted, setMounted] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  useEffect(() => setMounted(true), []);
  const { data: balance } = useBalance({
    address,
    chainId: qieTestnet.id,
    query: { enabled: !!address, refetchInterval: 10_000 },
  });

  // Server and first render: a neutral placeholder of the same height, so the
  // wallet (which only exists in this browser) does not cause a mismatch.
  if (!mounted) {
    return <div className="mt-8 h-[92px] rounded border border-border bg-surface" />;
  }

  if (isConnected && address) {
    const qie = balance ? Number(formatEther(balance.value)) : null;
    return (
      <div className="mt-8 flex flex-wrap items-center gap-3 rounded border border-success/40 bg-success/5 px-4 py-3">
        <span className="flex h-8 w-8 items-center justify-center rounded bg-success/15 text-success">
          <Check className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-mono text-xs font-semibold text-foreground">Your wallet is ready</p>
          <p className="truncate font-mono text-[11px] text-muted-foreground">
            <WalletText address={address} />
            {qie !== null && (
              <>
                {" · "}
                {qie.toLocaleString(undefined, { maximumFractionDigits: 4 })} test QIE on QIE
                Testnet
              </>
            )}
          </p>
        </div>
        {qie === 0 && (
          <a
            href="https://www.qie.digital/faucet"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-mono text-[11px] text-primary hover:underline"
          >
            Get test QIE <ArrowUpRight className="h-3 w-3" />
          </a>
        )}
      </div>
    );
  }

  return (
    <div className="mt-8 rounded border border-border bg-surface p-4">
      <div className="flex items-start gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-surface-2 text-muted-foreground">
          <Wallet className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-mono text-xs font-semibold text-foreground">First, a wallet</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            It holds what you deploy. One click makes one in this browser, with free test QIE in it.
          </p>
          <div className="mt-3 max-w-md">
            <InstantWallet onDone={() => {}} />
          </div>
          <button
            onClick={() => setConnectOpen(true)}
            className="mt-2 font-mono text-[11px] text-muted-foreground hover:text-primary"
          >
            I already have QIE Wallet or MetaMask
          </button>
        </div>
      </div>
      {connectOpen && <ConnectModal onClose={() => setConnectOpen(false)} />}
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
      <span className="mt-1 flex-1 text-xs leading-relaxed text-muted-foreground">{body}</span>
      <span className="mt-3 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-primary">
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
