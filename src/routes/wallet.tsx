import { useEffect, useMemo, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowDownLeft, ArrowUpRight, Check, Copy, Fuel, Wallet } from "lucide-react";
import { useAccount, useBalance } from "wagmi";
import { PageHeader } from "@/components/shared/PageHeader";
import { NetworkSelector } from "@/components/web3/NetworkSelector";
import { ConnectModal } from "@/components/web3/ConnectModal";
import { ReceiveDialog } from "@/components/wallet/ReceiveDialog";
import { SendDialog } from "@/components/wallet/SendDialog";
import {
  AccountsSection,
  ActivitySection,
  AssetsSection,
  NetworksSection,
  NftSection,
  QieIdSection,
  SettingsSection,
} from "@/components/wallet/sections";
import type { WalletAsset } from "@/components/wallet/types";
import { useActiveChain } from "@/hooks/useActiveChain";
import { useCopy } from "@/hooks/useCopy";
import { useQieName } from "@/hooks/useQieIdentity";
import { useWalletExplorer } from "@/hooks/useWalletExplorer";
import { accountLabel } from "@/lib/burner/accounts";
import { useBurner } from "@/lib/burner/store";
import { chainById } from "@/lib/active-chain";
import { gasLink, nativeSymbol } from "@/lib/chains";
import type { ExStats, ExToken } from "@/lib/explorer/types";
import { truncateAddress } from "@/lib/wallet";
import { formatAmount, formatUsd, usdValue } from "@/lib/wallet/amounts";
import { cn } from "@/lib/utils";

const TABS = [
  { id: "assets", label: "Assets" },
  { id: "nfts", label: "NFTs" },
  { id: "activity", label: "Activity" },
  { id: "qie-id", label: "QIE ID" },
  { id: "accounts", label: "Accounts" },
  { id: "networks", label: "Networks" },
  { id: "settings", label: "Settings" },
] as const;
type Tab = (typeof TABS)[number]["id"];

export const Route = createFileRoute("/wallet")({
  head: () => ({ meta: [{ title: "Wallet: DevStation" }] }),
  validateSearch: (s: Record<string, unknown>): { tab?: Tab } =>
    TABS.some((t) => t.id === s.tab) ? { tab: s.tab as Tab } : {},
  component: WalletPage,
});

interface TokenBalance {
  token: ExToken | null;
  value: string;
}

/** QIE itself, then each ERC-20 the explorer says the wallet holds. */
function useWalletAssets(address: `0x${string}` | undefined, chainId: number) {
  const native = useBalance({
    address,
    chainId,
    query: { enabled: !!address, refetchInterval: 30_000 },
  });
  const tokens = useWalletExplorer<TokenBalance[]>(
    chainId,
    address ? `/addresses/${address}/token-balances` : null,
    { refetchInterval: 60_000 },
  );
  // Test QIE has no price: amounts on Testnet are shown without dollars.
  const testnet = chainById(chainId)?.testnet === true;
  const stats = useWalletExplorer<ExStats>(chainId, testnet ? null : "/stats");
  const assets = useMemo<WalletAsset[]>(() => {
    const symbol = nativeSymbol(chainId);
    const balance = native.data?.value ?? 0n;
    const list: WalletAsset[] = [
      {
        key: "native",
        kind: "native",
        symbol,
        name: "QIE",
        decimals: 18,
        balance,
        usd: usdValue(balance, 18, stats.data?.coin_price),
      },
    ];
    for (const t of tokens.data ?? []) {
      const tok = t.token;
      if (!tok || tok.type !== "ERC-20" || !/^0x[0-9a-fA-F]{40}$/.test(tok.address)) continue;
      const decimals = Number(tok.decimals ?? 18);
      let value: bigint;
      try {
        value = BigInt(t.value);
      } catch {
        continue;
      }
      if (value === 0n || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) continue;
      list.push({
        key: tok.address.toLowerCase(),
        kind: "erc20",
        address: tok.address as `0x${string}`,
        symbol: (tok.symbol ?? "TOKEN").slice(0, 12),
        name: (tok.name ?? truncateAddress(tok.address)).slice(0, 48),
        decimals,
        balance: value,
        icon: tok.icon_url,
        usd: testnet ? null : usdValue(value, decimals, tok.exchange_rate),
      });
    }
    return list;
  }, [native.data?.value, tokens.data, stats.data?.coin_price, chainId, testnet]);
  const total = assets.reduce<number | null>(
    (sum, a) => (a.usd === null ? sum : (sum ?? 0) + a.usd),
    null,
  );
  return {
    assets,
    total,
    nativeLoaded: !!native.data,
    loading: tokens.isLoading,
    failed: tokens.isError,
  };
}

function WalletPage() {
  // The wallet lives in this browser: render the server's "not connected"
  // state until mounted, so the two agree, then the real one.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const { address, isConnected } = useAccount();
  return (
    <div>
      <PageHeader breadcrumb={["DevStation", "Wallet"]} title="Wallet" />
      <div className="mx-auto max-w-5xl space-y-5 py-6 px-5 sm:px-8 lg:px-12">
        {mounted && isConnected && address ? <Connected address={address} /> : <NotConnected />}
      </div>
    </div>
  );
}

function NotConnected() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col items-center gap-3 rounded border border-border bg-surface px-6 py-12 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/15 text-primary">
        <Wallet className="h-6 w-6" />
      </span>
      <h2 className="font-mono text-base font-bold text-foreground">No wallet connected</h2>
      <p className="max-w-sm font-mono text-xs text-muted-foreground">
        Create a DevStation Wallet in one click, or open the one you already have in this browser.
      </p>
      <button
        onClick={() => setOpen(true)}
        className="mt-2 inline-flex items-center gap-1.5 rounded bg-primary px-4 py-2 font-mono text-xs font-medium text-primary-foreground hover:bg-primary-hover"
      >
        <Wallet className="h-3.5 w-3.5" /> Connect Wallet
      </button>
      {open && <ConnectModal onClose={() => setOpen(false)} />}
    </div>
  );
}

function Connected({ address }: { address: `0x${string}` }) {
  const { tab = "assets" } = Route.useSearch();
  const navigate = useNavigate({ from: "/wallet" });
  const { chainId } = useActiveChain();
  const { assets, total, nativeLoaded, loading, failed } = useWalletAssets(address, chainId);
  const qieName = useQieName(address);
  const accounts = useBurner((s) => s.accounts);
  const { copied, copy } = useCopy();
  const [send, setSend] = useState<string | null>(null);
  const [receive, setReceive] = useState(false);
  const native = assets[0];
  const gas = gasLink(chainId);
  const label = accounts ? accountLabel(accounts, accounts.active) : "Wallet";

  return (
    <>
      <section className="rounded border border-border bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="font-mono text-[10.5px] uppercase tracking-wider text-meta">
              {label}
            </div>
            {qieName && !qieName.free && (
              <div className="mt-0.5 truncate font-mono text-sm font-semibold text-foreground">
                {qieName.full}
              </div>
            )}
            <button
              onClick={() => void copy(address, { success: "Address copied" })}
              className="group mt-1 inline-flex max-w-full items-center gap-1.5 font-mono text-xs text-muted-foreground hover:text-foreground"
              title={address}
            >
              <span className="truncate sm:hidden">{truncateAddress(address)}</span>
              <span className="hidden truncate sm:inline">{address}</span>
              {copied ? (
                <Check className="h-3 w-3 shrink-0 text-success" />
              ) : (
                <Copy className="h-3 w-3 shrink-0 text-meta group-hover:text-muted-foreground" />
              )}
            </button>
          </div>
          <NetworkSelector className="w-full sm:w-48" />
        </div>

        <div className="mt-5">
          <div className="font-mono text-2xl font-bold text-foreground sm:text-3xl">
            {nativeLoaded ? formatAmount(native.balance, 18) : "…"}{" "}
            <span className="text-base font-semibold text-muted-foreground">{native.symbol}</span>
          </div>
          {total !== null && (
            <div className="mt-0.5 font-mono text-xs text-meta">≈ {formatUsd(total)} in all</div>
          )}
        </div>

        <div className="mt-5 grid grid-cols-3 gap-2 sm:flex">
          <Action icon={ArrowUpRight} label="Send" onClick={() => setSend("native")} />
          <Action icon={ArrowDownLeft} label="Receive" onClick={() => setReceive(true)} />
          <a
            href={gas.url}
            target="_blank"
            rel="noreferrer"
            title={gas.label}
            className="flex flex-col items-center gap-1 rounded border border-border bg-background px-4 py-2 font-mono text-[11px] text-muted-foreground transition hover:border-primary/50 hover:text-foreground sm:flex-row sm:gap-1.5"
          >
            <Fuel className="h-4 w-4 sm:h-3.5 sm:w-3.5" /> Get QIE
          </a>
        </div>
      </section>

      <div
        role="tablist"
        aria-label="Wallet sections"
        className="-mx-1 flex gap-1 overflow-x-auto border-b border-border px-1"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => void navigate({ search: { tab: t.id }, replace: true })}
            className={cn(
              "-mb-px shrink-0 border-b-2 px-3 py-2 font-mono text-xs transition",
              tab === t.id
                ? "border-primary text-foreground"
                : "border-transparent text-meta hover:text-muted-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel">
        {tab === "assets" && (
          <AssetsSection assets={assets} loading={loading} failed={failed} onSend={setSend} />
        )}
        {tab === "nfts" && <NftSection address={address} chainId={chainId} />}
        {tab === "activity" && <ActivitySection address={address} chainId={chainId} />}
        {tab === "qie-id" && <QieIdSection address={address} />}
        {tab === "accounts" && <AccountsSection />}
        {tab === "networks" && <NetworksSection />}
        {tab === "settings" && <SettingsSection />}
      </div>

      {send && (
        <SendDialog from={address} assets={assets} initial={send} onClose={() => setSend(null)} />
      )}
      {receive && (
        <ReceiveDialog
          address={address}
          chainId={chainId}
          name={qieName && !qieName.free ? qieName.full : null}
          onClose={() => setReceive(false)}
        />
      )}
    </>
  );
}

function Action({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof Wallet;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="flex flex-col items-center gap-1 rounded border border-border bg-background px-4 py-2 font-mono text-[11px] text-muted-foreground transition hover:border-primary/50 hover:text-foreground sm:flex-row sm:gap-1.5"
    >
      <Icon className="h-4 w-4 sm:h-3.5 sm:w-3.5" /> {label}
    </button>
  );
}
