import { useEffect, useMemo, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowDownLeft, ArrowUpRight, Check, Copy, Fuel, Wallet } from "lucide-react";
import { useAccount, useBalance } from "wagmi";
import { Loading } from "@/components/shared/Loading";
import { PageHeader } from "@/components/shared/PageHeader";
import { NetworkSelector } from "@/components/web3/NetworkSelector";
import { ConnectModal } from "@/components/web3/ConnectModal";
import { ReceiveDialog } from "@/components/wallet/ReceiveDialog";
import { SendDialog } from "@/components/wallet/SendDialog";
import {
  AccountsSection,
  ActivitySection,
  AssetsSection,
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
import { QIE_LOGO, knownTokens } from "@/lib/wallet/known-tokens";
import { cn } from "@/lib/utils";
import { GasAnchor } from "@/components/web3/GasAnchor";

const TABS = [
  { id: "assets", label: "Assets" },
  { id: "nfts", label: "NFTs" },
  { id: "activity", label: "Activity" },
  { id: "qie-id", label: "QIE ID" },
  { id: "accounts", label: "Accounts" },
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

/** QIE itself, the network's listed tokens (held or not), then any other
 *  ERC-20 the explorer says the wallet holds. */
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
  // Test QIE has no price: Testnet amounts are worth $0.
  const testnet = chainById(chainId)?.testnet === true;
  const stats = useWalletExplorer<ExStats>(chainId, testnet ? null : "/stats");
  const assets = useMemo<WalletAsset[]>(() => {
    const qiePrice = testnet ? null : (stats.data?.coin_price ?? null);
    const price = (value: bigint, decimals: number, rate: string | null | undefined) =>
      testnet ? 0 : usdValue(value, decimals, rate);
    const balance = native.data?.value ?? 0n;
    const list: WalletAsset[] = [
      {
        key: "native",
        kind: "native",
        symbol: nativeSymbol(chainId),
        name: "QIE",
        decimals: 18,
        balance,
        icon: QIE_LOGO,
        usd: price(balance, 18, qiePrice),
      },
    ];
    const held = new Map<string, { tok: ExToken; value: bigint; decimals: number }>();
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
      held.set(tok.address.toLowerCase(), { tok, value, decimals });
    }
    for (const k of knownTokens(chainId)) {
      const key = k.address.toLowerCase();
      const h = held.get(key);
      held.delete(key);
      const value = h?.value ?? 0n;
      const rate = h?.tok.exchange_rate ?? (k.pegQie ? qiePrice : k.pegUsd ? "1" : null);
      list.push({
        key,
        kind: "erc20",
        address: k.address,
        symbol: k.symbol,
        name: k.name,
        decimals: k.decimals,
        balance: value,
        icon: k.logo,
        usd: value === 0n ? 0 : price(value, k.decimals, rate),
      });
    }
    for (const [key, { tok, value, decimals }] of held) {
      list.push({
        key,
        kind: "erc20",
        address: tok.address as `0x${string}`,
        symbol: (tok.symbol ?? "TOKEN").slice(0, 12),
        name: (tok.name ?? truncateAddress(tok.address)).slice(0, 48),
        decimals,
        balance: value,
        icon: tok.icon_url,
        usd: price(value, decimals, tok.exchange_rate),
      });
    }
    return list;
  }, [native.data?.value, tokens.data, stats.data?.coin_price, chainId, testnet]);
  // Held tokens with no market price are left out of the dollar total.
  const total = assets.reduce((sum, a) => sum + (a.usd ?? 0), 0);
  const unpriced = assets.filter((a) => a.usd === null && a.balance > 0n).length;
  const pricesLoading = !testnet && stats.isLoading;
  return {
    assets,
    total,
    unpriced,
    testnet,
    totalLoading: !native.data || tokens.isLoading || pricesLoading,
    loading: tokens.isLoading || !native.data,
    failed: tokens.isError,
  };
}

function WalletPage() {
  // The wallet lives in this browser: the server and the first client render
  // both show the loading state, then the real one once mounted and the
  // saved wallet has reconnected.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const { address, isConnected, status } = useAccount();
  const waiting = !mounted || status === "connecting" || status === "reconnecting";
  return (
    <div>
      <PageHeader breadcrumb={["DevStation", "Wallet"]} title="Wallet" />
      <div className="mx-auto max-w-5xl space-y-5 py-6 px-5 sm:px-8 lg:px-12">
        {waiting ? (
          <Loading label="Opening your wallet" className="py-16" />
        ) : isConnected && address ? (
          <Connected address={address} />
        ) : (
          <NotConnected />
        )}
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
  const { assets, total, unpriced, testnet, totalLoading, loading, failed } = useWalletAssets(
    address,
    chainId,
  );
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
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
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
          <NetworkSelector className="shrink-0 sm:w-48" />
        </div>

        <div className="mt-5">
          {totalLoading ? (
            <Loading label="Loading your balance" className="justify-start px-0 py-3" />
          ) : (
            <>
              <div className="font-mono text-2xl font-bold text-foreground sm:text-3xl">
                {formatUsd(total)}
              </div>
              <div className="mt-0.5 font-mono text-xs text-meta">
                {formatAmount(native.balance, 18)} {native.symbol}
                {testnet && " · test tokens have no dollar value"}
                {!testnet &&
                  unpriced > 0 &&
                  ` · ${unpriced} token${unpriced > 1 ? "s" : ""} without a price`}
              </div>
            </>
          )}
        </div>

        <div className="mt-5 grid grid-cols-3 gap-2 sm:flex">
          <Action icon={ArrowUpRight} label="Send" onClick={() => setSend("native")} />
          <Action icon={ArrowDownLeft} label="Receive" onClick={() => setReceive(true)} />
          <GasAnchor
            gas={gas}
            title={gas.label}
            className="flex flex-col items-center gap-1 rounded border border-border bg-background px-4 py-2 font-mono text-[11px] text-muted-foreground transition hover:border-primary/50 hover:text-foreground sm:flex-row sm:gap-1.5"
          >
            <Fuel className="h-4 w-4 sm:h-3.5 sm:w-3.5" /> Get QIE
          </GasAnchor>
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
        {tab === "settings" && <SettingsSection />}
      </div>

      {send && (
        <SendDialog
          from={address}
          assets={assets.filter((a) => a.kind === "native" || a.balance > 0n)}
          initial={send}
          onClose={() => setSend(null)}
        />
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
