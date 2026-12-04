import { useEffect, useState } from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  Fuel,
  Trash2,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { useAccount } from "wagmi";
import { Loading } from "@/components/shared/Loading";
import { PageHeader } from "@/components/shared/PageHeader";
import { ReceiveDialog } from "@/components/wallet/ReceiveDialog";
import { SendDialog } from "@/components/wallet/SendDialog";
import { Panel, TokenIcon } from "@/components/wallet/sections";
import type { WalletAsset } from "@/components/wallet/types";
import { GasAnchor } from "@/components/web3/GasAnchor";
import { NetworkSelector } from "@/components/web3/NetworkSelector";
import { useActiveChain } from "@/hooks/useActiveChain";
import { useCopy } from "@/hooks/useCopy";
import { useQieName } from "@/hooks/useQieIdentity";
import { useWalletAssets } from "@/hooks/useWalletAssets";
import { useWalletExplorer } from "@/hooks/useWalletExplorer";
import { chainConfig, gasLink } from "@/lib/chains";
import { slugForChainId } from "@/lib/explorer/network";
import type { ExToken, ExTokenTransfer, ExTx } from "@/lib/explorer/types";
import { truncateAddress } from "@/lib/wallet";
import { formatAmount, formatUsd } from "@/lib/wallet/amounts";
import { ago } from "@/lib/wallet/ago";
import { removeCustomToken } from "@/lib/wallet/custom-tokens";

export const Route = createFileRoute("/wallet_/token/$token")({
  params: {
    parse: ({ token }) => ({
      token: /^0x[0-9a-fA-F]{40}$/.test(token) ? token.toLowerCase() : "native",
    }),
    stringify: ({ token }) => ({ token }),
  },
  head: () => ({ meta: [{ title: "Token: DevStation Wallet" }] }),
  component: TokenPage,
});

function TokenPage() {
  // The wallet lives in this browser: wait for it as the Wallet page does.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const { address, isConnected, status } = useAccount();
  const waiting = !mounted || status === "connecting" || status === "reconnecting";
  return (
    <div>
      <PageHeader breadcrumb={["DevStation", "Wallet", "Token"]} title="Token" />
      <div className="mx-auto max-w-5xl space-y-5 px-5 py-6 sm:px-8 lg:px-12">
        {waiting ? (
          <Loading label="Opening your wallet" className="py-16" />
        ) : isConnected && address ? (
          <TokenView address={address} />
        ) : (
          <div className="flex flex-col items-center gap-3 rounded border border-border bg-surface px-6 py-12 text-center">
            <Wallet className="h-6 w-6 text-primary" />
            <p className="font-mono text-xs text-muted-foreground">No wallet connected.</p>
            <Link
              to="/wallet"
              className="rounded bg-primary px-4 py-2 font-mono text-xs font-medium text-primary-foreground hover:bg-primary-hover"
            >
              Open Wallet
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

function TokenView({ address }: { address: `0x${string}` }) {
  const { token } = Route.useParams();
  const navigate = useNavigate();
  const { chainId } = useActiveChain();
  const { assets, testnet, loading } = useWalletAssets(address, chainId);
  const qieName = useQieName(address);
  const [send, setSend] = useState(false);
  const [receive, setReceive] = useState(false);
  const asset = assets.find((a) => a.key === token);
  const network = chainConfig(chainId).name;

  if (!asset) {
    if (loading) return <Loading label="Loading the token" className="py-16" />;
    return (
      <div className="rounded border border-border bg-surface px-6 py-12 text-center font-mono text-xs text-muted-foreground">
        This token is not in your wallet on {network}.
        <div className="mt-4 flex justify-center gap-2">
          <NetworkSelector className="w-48" />
          <Link
            to="/wallet"
            className="rounded border border-border px-3 py-2 text-foreground hover:border-primary/50"
          >
            Back to Wallet
          </Link>
        </div>
      </div>
    );
  }

  const gas = gasLink(chainId);
  const remove = () => {
    if (!asset.address) return;
    removeCustomToken(chainId, asset.address);
    toast.success(`${asset.symbol} removed from your wallet`);
    void navigate({ to: "/wallet" });
  };

  return (
    <>
      <section className="rounded border border-border bg-surface p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <TokenIcon asset={asset} size="h-11 w-11" />
            <div className="min-w-0">
              <h2 className="truncate font-mono text-base font-bold text-foreground">
                {asset.name}
              </h2>
              <div className="font-mono text-xs text-meta">{asset.symbol}</div>
            </div>
          </div>
          <NetworkSelector className="shrink-0 sm:w-48" />
        </div>

        <div className="mt-5">
          <div className="font-mono text-2xl font-bold text-foreground sm:text-3xl">
            {formatAmount(asset.balance, asset.decimals, 6)} {asset.symbol}
          </div>
          <div className="mt-0.5 font-mono text-xs text-meta">
            {testnet
              ? "Test tokens have no dollar value"
              : asset.usd !== null
                ? `${formatUsd(asset.usd)} · 1 ${asset.symbol} = ${priceText(asset.price)}`
                : "No market price yet"}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-3 gap-2 sm:flex">
          <Action
            icon={ArrowUpRight}
            label="Send"
            onClick={() => setSend(true)}
            disabled={asset.balance === 0n}
          />
          <Action icon={ArrowDownLeft} label="Receive" onClick={() => setReceive(true)} />
          {(gas.plugin || asset.kind === "native") && (
            <GasAnchor gas={gas} title={gas.label} className={ACTION}>
              {gas.plugin ? (
                <>
                  <ArrowLeftRight className="h-4 w-4 sm:h-3.5 sm:w-3.5" /> Swap
                </>
              ) : (
                <>
                  <Fuel className="h-4 w-4 sm:h-3.5 sm:w-3.5" /> Get QIE
                </>
              )}
            </GasAnchor>
          )}
        </div>
      </section>

      <About asset={asset} chainId={chainId} onRemove={asset.custom ? remove : undefined} />
      <TokenActivity asset={asset} address={address} chainId={chainId} />

      {send && (
        <SendDialog
          from={address}
          assets={assets.filter((a) => a.kind === "native" || a.balance > 0n)}
          initial={asset.key}
          onClose={() => setSend(false)}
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

function priceText(price: number | null): string {
  if (price === null) return "no price";
  if (price >= 0.01) return formatUsd(price);
  return `$${price.toPrecision(3)}`;
}

function About({
  asset,
  chainId,
  onRemove,
}: {
  asset: WalletAsset;
  chainId: number;
  onRemove?: () => void;
}) {
  const network = slugForChainId(chainId);
  const info = useWalletExplorer<ExToken>(
    chainId,
    asset.address ? `/tokens/${asset.address}` : null,
  );
  const { copied, copy } = useCopy();
  const supply =
    info.data?.total_supply && /^\d+$/.test(info.data.total_supply)
      ? formatAmount(BigInt(info.data.total_supply), asset.decimals, 2)
      : null;
  const holders = info.data?.holders ? Number(info.data.holders).toLocaleString("en-US") : null;

  return (
    <Panel
      title="About"
      action={
        asset.address ? (
          <Link
            to="/explorer/$network/token/$hash"
            params={{ network, hash: asset.address }}
            className="inline-flex items-center gap-1 font-mono text-[10.5px] text-primary hover:underline"
          >
            View in Explorer <ExternalLink className="h-3 w-3" />
          </Link>
        ) : undefined
      }
    >
      <dl className="grid grid-cols-2 gap-4 font-mono text-xs sm:grid-cols-4">
        <Fact label="Network" value={chainConfig(chainId).name} />
        <Fact label="Type" value={asset.kind === "native" ? "Native coin" : "ERC-20 token"} />
        <Fact label="Decimals" value={String(asset.decimals)} />
        {asset.kind === "erc20" && <Fact label="Holders" value={holders ?? "—"} />}
        {asset.kind === "erc20" && (
          <Fact label="Total supply" value={supply ? `${supply} ${asset.symbol}` : "—"} />
        )}
        {asset.address && (
          <div className="col-span-2 min-w-0 sm:col-span-3">
            <dt className="text-[10.5px] uppercase tracking-wider text-meta">Contract</dt>
            <dd>
              <button
                onClick={() => void copy(asset.address!, { success: "Contract address copied" })}
                className="group inline-flex max-w-full items-center gap-1.5 text-foreground hover:text-primary"
                title={asset.address}
              >
                <span className="truncate sm:hidden">{truncateAddress(asset.address)}</span>
                <span className="hidden truncate sm:inline">{asset.address}</span>
                {copied ? (
                  <Check className="h-3 w-3 shrink-0 text-success" />
                ) : (
                  <Copy className="h-3 w-3 shrink-0 text-meta" />
                )}
              </button>
            </dd>
          </div>
        )}
      </dl>
      {asset.kind === "native" && (
        <p className="mt-4 font-mono text-[10.5px] text-meta">
          QIE is the native coin of QIE Blockchain. Every transaction pays its network fee in QIE.
        </p>
      )}
      {onRemove && (
        <div className="mt-4 flex items-center justify-between gap-3 border-t border-border pt-3">
          <p className="font-mono text-[10.5px] text-meta">
            You added this token. Removing it only hides it here; your balance stays on chain.
          </p>
          <button
            onClick={onRemove}
            className="inline-flex shrink-0 items-center gap-1.5 rounded border border-border px-3 py-1.5 font-mono text-[11px] text-muted-foreground hover:border-danger/50 hover:text-danger"
          >
            <Trash2 className="h-3.5 w-3.5" /> Remove
          </button>
        </div>
      )}
    </Panel>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10.5px] uppercase tracking-wider text-meta">{label}</dt>
      <dd className="truncate text-foreground" title={value}>
        {value}
      </dd>
    </div>
  );
}

interface Movement {
  hash: string;
  out: boolean;
  other: { hash: string; name?: string | null } | null;
  value: bigint;
  timestamp: string | null;
  failed: boolean;
}

/** This token's transfers in and out of the wallet. */
function TokenActivity({
  asset,
  address,
  chainId,
}: {
  asset: WalletAsset;
  address: string;
  chainId: number;
}) {
  const native = asset.kind === "native";
  const txs = useWalletExplorer<{ items: ExTx[] }>(
    chainId,
    native ? `/addresses/${address}/transactions` : null,
    { refetchInterval: 30_000 },
  );
  const transfers = useWalletExplorer<{ items: ExTokenTransfer[] }>(
    chainId,
    native ? null : `/addresses/${address}/token-transfers?type=ERC-20&token=${asset.address}`,
    { refetchInterval: 30_000 },
  );
  const q = native ? txs : transfers;
  const me = address.toLowerCase();
  const items: Movement[] = native
    ? (txs.data?.items ?? [])
        .map((tx) => ({
          hash: tx.hash,
          out: tx.from?.hash.toLowerCase() === me,
          other: tx.from?.hash.toLowerCase() === me ? tx.to : tx.from,
          value: safeBig(tx.value),
          timestamp: tx.timestamp,
          failed: tx.status === "error",
        }))
        .filter((m) => m.value > 0n)
    : (transfers.data?.items ?? [])
        .filter((t) => t.token?.address?.toLowerCase() === asset.address?.toLowerCase())
        .map((t) => ({
          hash: t.transaction_hash,
          out: t.from?.hash.toLowerCase() === me,
          other: t.from?.hash.toLowerCase() === me ? t.to : t.from,
          value: safeBig(t.total?.value ?? "0"),
          timestamp: t.timestamp,
          failed: false,
        }));
  const network = slugForChainId(chainId);

  return (
    <Panel title="Activity">
      {q.isLoading ? (
        <Loading label="Loading activity" />
      ) : q.isError ? (
        <p className="py-6 text-center font-mono text-xs text-meta">
          The explorer could not load this token's activity. Try again shortly.
        </p>
      ) : items.length === 0 ? (
        <p className="py-6 text-center font-mono text-xs text-meta">
          No {asset.symbol} transfers yet.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((m, i) => {
            const Icon = m.out ? ArrowUpRight : ArrowDownLeft;
            return (
              <li key={`${m.hash}-${i}`}>
                <Link
                  to="/explorer/$network/tx/$hash"
                  params={{ network, hash: m.hash }}
                  className="-mx-2 flex items-center gap-3 rounded px-2 py-2.5 hover:bg-background/60"
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                      m.failed
                        ? "bg-danger/15 text-danger"
                        : m.out
                          ? "bg-primary/15 text-primary"
                          : "bg-success/15 text-success"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-xs text-foreground">
                      {m.out ? "Sent" : "Received"}
                      {m.failed && <span className="ml-1.5 text-danger">failed</span>}
                    </div>
                    <div className="truncate font-mono text-[10.5px] text-meta">
                      {m.other
                        ? `${m.out ? "to" : "from"} ${m.other.name ?? truncateAddress(m.other.hash)}`
                        : ""}
                      {m.timestamp ? ` · ${ago(m.timestamp)}` : ""}
                    </div>
                  </div>
                  <div
                    className={`font-mono text-xs ${m.out ? "text-foreground" : "text-success"}`}
                  >
                    {m.out ? "-" : "+"}
                    {formatAmount(m.value, asset.decimals)} {asset.symbol}
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function safeBig(v: string): bigint {
  try {
    return BigInt(v);
  } catch {
    return 0n;
  }
}

const ACTION =
  "flex flex-col items-center gap-1 rounded border border-border bg-background px-4 py-2 font-mono text-[11px] text-muted-foreground transition hover:border-primary/50 hover:text-foreground disabled:opacity-40 sm:flex-row sm:gap-1.5";

function Action({
  icon: Icon,
  label,
  onClick,
  disabled,
}: {
  icon: typeof Wallet;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button onClick={onClick} disabled={disabled} className={ACTION}>
      <Icon className="h-4 w-4 sm:h-3.5 sm:w-3.5" /> {label}
    </button>
  );
}
