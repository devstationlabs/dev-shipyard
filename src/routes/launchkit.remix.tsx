import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useAccount, useBalance, useDisconnect } from "wagmi";
import { formatEther } from "viem";
import {
  Activity,
  Maximize2,
  Minimize2,
  ExternalLink,
  Info,
  Loader2,
  LogOut,
  RotateCw,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";
import { ClientOnly } from "@/components/shared/ClientOnly";
import { ConnectModal } from "@/components/web3/ConnectModal";
import { ARM_DELAY_MS } from "@/components/web3/TxApprovalDialog";
import { useActiveChain } from "@/hooks/useActiveChain";
import { useQieName } from "@/hooks/useQieIdentity";
import { useRemixWalletBridge } from "@/hooks/useRemixWalletBridge";
import { getRemixIdeOrigin } from "@/lib/remix-ide/config.functions";
import { resumePendingRemixTxs, useRemixActivity, type RemixTx } from "@/lib/remix-ide/activity";
import { slugForChainId } from "@/lib/explorer/network";
import { chainConfig } from "@/lib/chains";
import { cn } from "@/lib/utils";
import { truncateAddress, truncateHash } from "@/lib/wallet";

// Remix IDE, inside DevStation.
//
// The real Remix IDE fills the page, served by DevStation from its own Remix
// address (lib/remix-ide/host.server.ts) so its code never shares an origin
// with the wallet. Inside Remix, Deploy & run lists "DevStation Wallet": every
// deploy and call Remix makes is signed by the wallet connected here, after
// the person approves it on DevStation's approval screen, on QIE Testnet or
// Mainnet. What Remix sends shows in the activity list, and deployments are
// saved to Projects.
//
// A deployment with no Remix address (local development) shows Remix's public
// site instead, which cannot use the DevStation wallet; the page says so.

const PUBLIC_REMIX = "https://app.remix.live/";
const QIE_EVM_VERSION = "shanghai";
const HINT_KEY = "devstation-remix-wallet-hint-done";
/** Remix is large (about 10 MB of code on a first visit). */
const LOAD_TIMEOUT_MS = 60_000;
/** Once the page has loaded, the wallet script answers at once. */
const BRIDGE_TIMEOUT_MS = 15_000;

export const Route = createFileRoute("/launchkit/remix")({
  head: () => ({ meta: [{ title: "Remix IDE: DevStation" }] }),
  loader: () => getRemixIdeOrigin(),
  component: RemixPage,
});

function RemixPage() {
  const { origin } = Route.useLoaderData();
  return (
    <ClientOnly fallback={null}>
      <RemixIde origin={origin} />
    </ClientOnly>
  );
}

type FrameState = "loading" | "loaded" | "timed-out";

function RemixIde({ origin }: { origin: string | null }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const { connectOpen, closeConnect, openConnect, bridgeReady, hello, mainnetAsk } =
    useRemixWalletBridge(frame, origin);
  const [frameKey, setFrameKey] = useState(0);
  const [frameState, setFrameState] = useState<FrameState>("loading");
  const [bridgeLate, setBridgeLate] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  // Full screen: Remix over the whole window (the console's sidebar hidden),
  // and the browser's full-screen mode where it allows it. The approval
  // screen still opens above it: it is the console's, not Remix's.
  const [focus, setFocus] = useState(false);
  const toggleFocus = () => {
    const next = !focus;
    setFocus(next);
    try {
      if (next && !document.fullscreenElement) void document.documentElement.requestFullscreen?.();
      if (!next && document.fullscreenElement) void document.exitFullscreen?.();
    } catch {
      /* the browser may refuse; the page still fills the window */
    }
  };
  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) setFocus(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const [showHint, setShowHint] = useState(false);
  const items = useRemixActivity((s) => s.items);
  const hydrate = useRemixActivity((s) => s.hydrate);
  const pending = items.filter((t) => t.status === "pending").length;

  useEffect(() => {
    hydrate();
    resumePendingRemixTxs();
    try {
      setShowHint(localStorage.getItem(HINT_KEY) !== "1");
    } catch {
      setShowHint(true);
    }
  }, [hydrate]);

  // Loading, and what happens when it does not finish.
  useEffect(() => {
    if (frameState !== "loading") return;
    const t = setTimeout(() => setFrameState("timed-out"), LOAD_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [frameState, frameKey]);
  useEffect(() => {
    setBridgeLate(false);
    if (!origin || frameState !== "loaded" || bridgeReady) return;
    const t = setTimeout(() => setBridgeLate(true), BRIDGE_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [origin, frameState, bridgeReady]);

  const reload = () => {
    setFrameState("loading");
    setFrameKey((k) => k + 1);
  };

  // A transaction sent from now on opens the list, so the person sees it
  // land; the saved list coming back on a reload does not.
  const hydrated = useRemixActivity((s) => s.hydrated);
  const latest = items[0]?.hash;
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!hydrated) return;
    if (seen.current === null) {
      seen.current = latest ?? "";
      return;
    }
    if (latest && latest !== seen.current) setShowActivity(true);
    seen.current = latest ?? "";
  }, [hydrated, latest]);

  const dismissHint = () => {
    setShowHint(false);
    try {
      localStorage.setItem(HINT_KEY, "1");
    } catch {
      /* fine */
    }
  };

  // `evmVersion=shanghai`: QIE's EVM has no MCOPY (Cancun), so code Remix
  // compiles for its newest default deploys but fails when called ("invalid
  // opcode 0x5e"); DevStation's own compiler targets shanghai for the same
  // reason (lib/compiler.worker.ts). On DevStation's Remix address the wallet
  // script also keeps phones on the IDE; Remix's public site needs
  // `nomobileredirect` in the address for that, which drops the hash, so it
  // goes without the EVM setting.
  const src = origin
    ? `${origin}/#evmVersion=${QIE_EVM_VERSION}`
    : `${PUBLIC_REMIX}?nomobileredirect`;

  const problem =
    frameState === "timed-out"
      ? "Remix IDE did not load. Check your connection and reload."
      : bridgeLate
        ? "Remix loaded, but its DevStation Wallet is not connected. Reload Remix to reconnect it."
        : null;

  const bridge: BridgeState = !origin
    ? "off"
    : bridgeReady
      ? "ready"
      : frameState === "loaded"
        ? "waiting"
        : "loading";

  return (
    // The console's content area, edge to edge: Remix brings its own chrome.
    // Full height under the mobile top bar (49px); the whole screen on desktop.
    <div
      className={cn(
        "flex flex-col bg-background",
        focus ? "fixed inset-0 z-50 h-dvh" : "h-[calc(100dvh-49px)] md:h-dvh",
      )}
    >
      <Toolbar
        focus={focus}
        onFocus={toggleFocus}
        walletReady={!!origin}
        bridge={bridge}
        onConnect={openConnect}
        activityCount={items.length}
        pending={pending}
        onActivity={() => setShowActivity((v) => !v)}
      />
      {problem && (
        <div
          role="alert"
          className="flex items-center gap-2 border-b border-border bg-surface px-3 py-1.5 font-mono text-[10.5px] text-warning"
        >
          <span className="min-w-0 flex-1">{problem}</span>
          <button
            onClick={reload}
            className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-foreground hover:border-primary"
          >
            <RotateCw className="h-3 w-3" /> Reload Remix
          </button>
        </div>
      )}
      {origin && showHint && !problem && (
        <div className="flex items-start gap-2 border-b border-border bg-surface px-3 py-1.5 font-mono text-[10.5px] text-muted-foreground">
          <Info className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            In Remix, open <b className="text-foreground">Deploy &amp; run</b> → Environment →{" "}
            <b className="text-foreground">Browser Extension</b> →{" "}
            <b className="text-foreground">DevStation Wallet</b>. Every deploy asks you to approve
            it here.
          </span>
          <button
            onClick={dismissHint}
            className="rounded p-0.5 text-meta hover:text-foreground"
            aria-label="Hide"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
      {!origin && (
        <div className="border-b border-border bg-surface px-3 py-1.5 font-mono text-[10.5px] text-warning">
          This deployment has no Remix address, so Remix can&apos;t use the DevStation wallet here.
        </div>
      )}
      <div className="relative flex min-h-0 flex-1">
        <iframe
          key={frameKey}
          ref={frame}
          src={src}
          title="Remix IDE"
          onLoad={() => {
            setFrameState("loaded");
            hello();
          }}
          // Remix needs its own storage and workers, so no sandbox: it runs on
          // its own origin and cannot reach DevStation's pages or storage.
          allow="clipboard-read; clipboard-write"
          className="min-h-0 w-full flex-1 border-0 bg-background"
        />
        {frameState === "loading" && (
          <div className="absolute inset-0 flex items-center justify-center bg-background">
            <span className="inline-flex items-center gap-2 font-mono text-xs text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-primary" /> Loading Remix IDE…
            </span>
          </div>
        )}
        {showActivity && <ActivityPanel items={items} onClose={() => setShowActivity(false)} />}
      </div>
      {connectOpen && <ConnectModal onClose={closeConnect} />}
      {mainnetAsk && <MainnetAsk onAnswer={mainnetAsk} />}
    </div>
  );
}

type BridgeState = "off" | "loading" | "waiting" | "ready";

function Toolbar({
  walletReady,
  bridge,
  onConnect,
  activityCount,
  pending,
  onActivity,
  focus,
  onFocus,
}: {
  focus: boolean;
  onFocus: () => void;
  walletReady: boolean;
  bridge: BridgeState;
  onConnect: () => void;
  activityCount: number;
  pending: number;
  onActivity: () => void;
}) {
  const { address, isConnected, chainId: walletChainId } = useAccount();
  const { disconnect } = useDisconnect();
  const { chainId, supported, select } = useActiveChain();
  const name = useQieName(address);
  // The balance on the chain the wallet will sign on.
  const balanceChain = isConnected && walletChainId ? walletChainId : chainId;
  const { data: balance } = useBalance({
    address,
    chainId: balanceChain,
    query: { enabled: !!address, refetchInterval: 15_000 },
  });
  const qie = balance ? Number(formatEther(balance.value)).toFixed(4) : null;
  const mainnet = !supported.find((c) => c.id === chainId)?.testnet;

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-background px-3 py-1.5 font-mono text-[10.5px]">
      <span className="font-semibold text-foreground">Remix IDE</span>
      {walletReady && (
        <span
          className={`hidden items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] sm:inline-flex ${
            bridge === "ready" ? "border-primary/40 text-primary" : "border-border text-meta"
          }`}
          title={
            bridge === "ready"
              ? "DevStation Wallet is available in Remix"
              : "Waiting for Remix to load"
          }
        >
          <ShieldCheck className="h-3 w-3" />
          {bridge === "ready" ? "DevStation Wallet" : "Connecting…"}
        </span>
      )}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        <div
          className="flex overflow-hidden rounded border border-border"
          role="group"
          aria-label="Network"
        >
          {supported.map((c) => (
            <button
              key={c.id}
              onClick={() => select(c.id)}
              title={
                c.testnet
                  ? "QIE Testnet (1983): test QIE, no value"
                  : "QIE Mainnet (1990): real QIE"
              }
              className={`px-2 py-0.5 ${
                c.id === chainId
                  ? c.testnet
                    ? "bg-primary text-primary-foreground"
                    : "bg-warning text-background"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {c.testnet ? "Testnet" : "Mainnet"}
            </button>
          ))}
        </div>
        {isConnected && address ? (
          <span className="inline-flex items-center gap-1.5 rounded border border-border px-1.5 py-0.5 text-foreground">
            <span className="h-1.5 w-1.5 rounded-full bg-success" />
            <span title={address}>{name?.full ?? truncateAddress(address)}</span>
            {qie !== null && (
              <span className={mainnet ? "text-warning" : "text-muted-foreground"}>{qie} QIE</span>
            )}
            <button
              onClick={() => disconnect()}
              className="text-meta hover:text-foreground"
              aria-label="Disconnect wallet"
              title="Disconnect wallet"
            >
              <LogOut className="h-3 w-3" />
            </button>
          </span>
        ) : (
          <button
            onClick={onConnect}
            className="inline-flex items-center gap-1 rounded bg-primary px-2 py-0.5 text-primary-foreground hover:bg-primary-hover"
          >
            <Wallet className="h-3 w-3" /> Connect wallet
          </button>
        )}
        <Link
          to="/settings"
          className="hidden text-muted-foreground hover:text-foreground sm:inline"
          title="DevStation wallet settings"
        >
          Wallet
        </Link>
        <button
          onClick={onActivity}
          className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-muted-foreground hover:text-foreground"
          title="Transactions from Remix"
          aria-label="Transactions from Remix"
        >
          <Activity className="h-3 w-3" />
          {activityCount}
          {pending > 0 && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-warning" />}
        </button>
        <button
          onClick={onFocus}
          className="inline-flex items-center rounded border border-border p-1 text-muted-foreground transition-colors hover:text-foreground"
          title={focus ? "Exit full screen" : "Full screen"}
          aria-label={focus ? "Exit full screen" : "Full screen"}
          aria-pressed={focus}
        >
          {focus ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
        </button>
      </div>
    </div>
  );
}

const KIND: Record<RemixTx["kind"], string> = {
  deploy: "Deploy",
  call: "Call",
  transfer: "Transfer",
};

function ActivityPanel({ items, onClose }: { items: RemixTx[]; onClose: () => void }) {
  return (
    <aside
      aria-label="Transactions from Remix"
      className="absolute inset-y-0 right-0 z-10 flex w-full max-w-sm flex-col border-l border-border bg-background font-mono text-[10.5px] shadow-xl"
    >
      <div className="flex items-center justify-between border-b border-border px-3 py-2">
        <span className="font-semibold text-foreground">From Remix</span>
        <button onClick={onClose} className="text-meta hover:text-foreground" aria-label="Close">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {items.length === 0 ? (
          <p className="p-3 text-muted-foreground">
            Deploys and calls Remix makes with the DevStation wallet appear here.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((t) => (
              <ActivityRow key={t.hash} tx={t} />
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}

function ActivityRow({ tx }: { tx: RemixTx }) {
  const net = slugForChainId(tx.chainId);
  const qieExplorer = chainConfig(tx.chainId).explorerUrl.replace(/\/$/, "");
  const status =
    tx.status === "success"
      ? { label: "Confirmed", cls: "text-success" }
      : tx.status === "failed"
        ? { label: "Reverted", cls: "text-danger" }
        : tx.status === "unknown"
          ? { label: "Not found yet", cls: "text-meta" }
          : { label: "Pending", cls: "text-warning" };
  return (
    <li className="space-y-1 px-3 py-2" data-tx={tx.hash}>
      <div className="flex items-center justify-between">
        <span className="text-foreground">
          {KIND[tx.kind]}
          {tx.selector ? ` ${tx.selector}` : ""}
        </span>
        <span className={status.cls}>{status.label}</span>
      </div>
      <div className="text-muted-foreground">
        <span className={net === "mainnet" ? "text-warning" : ""}>
          {net === "mainnet" ? "QIE Mainnet" : "QIE Testnet"}
        </span>{" "}
        · {new Date(tx.sentAt).toLocaleTimeString()}
        {tx.blockNumber ? ` · block ${Number(tx.blockNumber).toLocaleString()}` : ""}
        {tx.gasUsed ? ` · ${Number(tx.gasUsed).toLocaleString()} gas` : ""}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <Link
          to="/explorer/$network/tx/$hash"
          params={{ network: net, hash: tx.hash }}
          className="text-primary hover:underline"
        >
          {truncateHash(tx.hash)}
        </Link>
        <a
          href={`${qieExplorer}/tx/${tx.hash}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-primary hover:underline"
        >
          QIE Explorer <ExternalLink className="h-3 w-3" />
        </a>
        {tx.contractAddress && (
          <Link
            to="/explorer/$network/address/$hash"
            params={{ network: net, hash: tx.contractAddress }}
            className="text-primary hover:underline"
          >
            Contract {truncateAddress(tx.contractAddress)}
          </Link>
        )}
        {tx.kind === "deploy" && tx.status === "success" && tx.contractAddress && (
          <>
            <Link
              to="/explorer/$network/verify"
              params={{ network: net }}
              search={{ address: tx.contractAddress }}
              className="text-primary hover:underline"
              title="Remix verifies on QIE's explorer after deploying; if it could not, verify here"
            >
              Verify
            </Link>
            <Link to="/launchkit/projects" className="text-primary hover:underline">
              In Projects
            </Link>
            <Link
              to="/hackathons"
              search={{ chainId: tx.chainId, contract: tx.contractAddress }}
              className="text-primary hover:underline"
            >
              Submit to a hackathon
            </Link>
          </>
        )}
      </div>
    </li>
  );
}

/** Remix asked to move the wallet onto QIE Mainnet. Nothing switches until the
 *  person says so here: after it, every send from Remix spends real QIE. */
function MainnetAsk({ onAnswer }: { onAnswer: (ok: boolean) => void }) {
  // As on the approval screen: the yes button does nothing for a moment, so
  // a question timed to pop up under a click cannot be answered by it.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setArmed(true), ARM_DELAY_MS);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onAnswer(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onAnswer]);
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="remix-mainnet-title"
    >
      <div className="w-full max-w-sm rounded-xl border border-border bg-surface p-4 shadow-2xl">
        <h2 id="remix-mainnet-title" className="font-mono text-sm font-bold text-foreground">
          Switch to QIE Mainnet?
        </h2>
        <p className="mt-2 text-xs text-muted-foreground">
          Remix IDE asked to move DevStation onto QIE Mainnet. Deploys and calls there spend real
          QIE and cannot be undone. Each one still needs your approval.
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            onClick={() => onAnswer(false)}
            className="rounded border border-border px-3 py-2 font-mono text-xs font-semibold text-foreground hover:bg-surface-2"
          >
            Stay on Testnet
          </button>
          <button
            onClick={() => onAnswer(true)}
            disabled={!armed}
            className="rounded bg-warning px-3 py-2 font-mono text-xs font-semibold text-background hover:opacity-90 disabled:opacity-50"
          >
            Switch to Mainnet
          </button>
        </div>
      </div>
    </div>
  );
}
