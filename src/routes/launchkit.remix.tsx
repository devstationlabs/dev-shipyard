import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { Activity, ExternalLink, Info, Wallet, X } from "lucide-react";
import { ClientOnly } from "@/components/shared/ClientOnly";
import { ConnectModal } from "@/components/web3/ConnectModal";
import { useActiveChain } from "@/hooks/useActiveChain";
import { useQieName } from "@/hooks/useQieIdentity";
import { useRemixWalletBridge } from "@/hooks/useRemixWalletBridge";
import { getRemixIdeOrigin } from "@/lib/remix-ide/config.functions";
import { useRemixActivity, type RemixTx } from "@/lib/remix-ide/activity";
import { slugForChainId } from "@/lib/explorer/network";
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

function RemixIde({ origin }: { origin: string | null }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const { connectOpen, closeConnect, openConnect } = useRemixWalletBridge(frame, origin);
  const [showActivity, setShowActivity] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const items = useRemixActivity((s) => s.items);
  const hydrate = useRemixActivity((s) => s.hydrate);
  const pending = items.filter((t) => t.status === "pending").length;

  useEffect(() => {
    hydrate();
    try {
      setShowHint(localStorage.getItem(HINT_KEY) !== "1");
    } catch {
      setShowHint(true);
    }
  }, [hydrate]);

  // A new transaction opens the list, so the person sees it land.
  const latest = items[0]?.hash;
  const seen = useRef(latest);
  useEffect(() => {
    if (latest && latest !== seen.current) setShowActivity(true);
    seen.current = latest;
  }, [latest]);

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

  return (
    // The console's content area, edge to edge: Remix brings its own chrome.
    // Full height under the mobile top bar (49px); the whole screen on desktop.
    <div className="flex h-[calc(100dvh-49px)] flex-col md:h-dvh">
      <Toolbar
        walletReady={!!origin}
        onConnect={openConnect}
        activityCount={items.length}
        pending={pending}
        onActivity={() => setShowActivity((v) => !v)}
      />
      {origin && showHint && (
        <div className="flex items-start gap-2 border-b border-border bg-surface px-3 py-1.5 font-mono text-[11px] text-muted-foreground">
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
        <div className="border-b border-border bg-surface px-3 py-1.5 font-mono text-[11px] text-warning">
          This deployment has no Remix address, so Remix can't use the DevStation wallet here.
        </div>
      )}
      <div className="relative flex min-h-0 flex-1">
        <iframe
          ref={frame}
          src={src}
          title="Remix IDE"
          // Remix needs its own storage and workers, so no sandbox: it runs on
          // its own origin and cannot reach DevStation's pages or storage.
          allow="clipboard-read; clipboard-write"
          className="min-h-0 w-full flex-1 border-0 bg-background"
        />
        {showActivity && <ActivityPanel items={items} onClose={() => setShowActivity(false)} />}
      </div>
      {connectOpen && <ConnectModal onClose={closeConnect} />}
    </div>
  );
}

function Toolbar({
  walletReady,
  onConnect,
  activityCount,
  pending,
  onActivity,
}: {
  walletReady: boolean;
  onConnect: () => void;
  activityCount: number;
  pending: number;
  onActivity: () => void;
}) {
  const { address, isConnected } = useAccount();
  const { chainId, supported, select } = useActiveChain();
  const name = useQieName(address);

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-background px-3 py-1.5 font-mono text-[11px]">
      <span className="font-semibold text-foreground">Remix IDE</span>
      {walletReady && (
        <span className="hidden rounded border border-primary/40 px-1.5 py-0.5 text-[10px] text-primary sm:inline">
          DevStation Wallet
        </span>
      )}
      <div className="ml-auto flex items-center gap-2">
        <div
          className="flex overflow-hidden rounded border border-border"
          role="group"
          aria-label="Network"
        >
          {supported.map((c) => (
            <button
              key={c.id}
              onClick={() => select(c.id)}
              className={`px-2 py-0.5 ${
                c.id === chainId
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {c.testnet ? "Testnet" : "Mainnet"}
            </button>
          ))}
        </div>
        {isConnected && address ? (
          <span
            className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-foreground"
            title={address}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-success" />
            {name?.full ?? truncateAddress(address)}
          </span>
        ) : (
          <button
            onClick={onConnect}
            className="inline-flex items-center gap-1 rounded bg-primary px-2 py-0.5 text-primary-foreground hover:bg-primary-hover"
          >
            <Wallet className="h-3 w-3" /> Connect wallet
          </button>
        )}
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
    <aside className="absolute inset-y-0 right-0 z-10 flex w-full max-w-sm flex-col border-l border-border bg-background font-mono text-[11px] shadow-xl">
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
  const status =
    tx.status === "success"
      ? { label: "Confirmed", cls: "text-success" }
      : tx.status === "failed"
        ? { label: "Failed", cls: "text-danger" }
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
        {net === "mainnet" ? "QIE Mainnet" : "QIE Testnet"} ·{" "}
        {new Date(tx.sentAt).toLocaleTimeString()}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        <Link
          to="/explorer/$network/tx/$hash"
          params={{ network: net, hash: tx.hash }}
          className="inline-flex items-center gap-1 text-primary hover:underline"
        >
          {truncateHash(tx.hash)} <ExternalLink className="h-3 w-3" />
        </Link>
        {tx.contractAddress && (
          <Link
            to="/explorer/$network/address/$hash"
            params={{ network: net, hash: tx.contractAddress }}
            className="inline-flex items-center gap-1 text-primary hover:underline"
          >
            Contract {truncateAddress(tx.contractAddress)}
          </Link>
        )}
        {tx.kind === "deploy" && tx.status === "success" && (
          <Link to="/launchkit/projects" className="text-primary hover:underline">
            In Projects
          </Link>
        )}
      </div>
    </li>
  );
}
