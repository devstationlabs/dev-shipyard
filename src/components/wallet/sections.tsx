import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ExternalLink,
  FileCode2,
  ImageOff,
  Loader2,
  Pencil,
  Plus,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useAccount } from "wagmi";
import { useActiveChain } from "@/hooks/useActiveChain";
import { useQieIdentity } from "@/hooks/useQieIdentity";
import { useWalletExplorer } from "@/hooks/useWalletExplorer";
import { PASSWORD_NEEDED, useBurner } from "@/lib/burner/store";
import { MAX_ACCOUNTS, accountLabel } from "@/lib/burner/accounts";
import { chainConfig, SUPPORTED_CHAINS } from "@/lib/chains";
import { slugForChainId } from "@/lib/explorer/network";
import type { ExTx } from "@/lib/explorer/types";
import { QIE_ID_REGISTER_URL } from "@/lib/qie/identity";
import { truncateAddress } from "@/lib/wallet";
import { formatAmount, formatUsd } from "@/lib/wallet/amounts";
import { WalletProfile } from "@/components/web3/WalletProfile";
import { UnlockWindow } from "@/components/web3/UnlockWindow";
import { Modal } from "./Modal";
import type { WalletAsset } from "./types";

export function Panel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded border border-border bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        <h2 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {title}
        </h2>
        {action}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center font-mono text-xs text-meta">{children}</p>;
}

function Loading() {
  return (
    <div className="flex justify-center py-6">
      <Loader2 className="h-4 w-4 animate-spin text-meta" />
    </div>
  );
}

function Failed({ what }: { what: string }) {
  return <Empty>The explorer could not load {what}. Try again shortly.</Empty>;
}

function TokenIcon({ asset }: { asset: Pick<WalletAsset, "icon" | "symbol"> }) {
  const [broken, setBroken] = useState(false);
  if (asset.icon && !broken) {
    return (
      <img
        src={asset.icon}
        alt=""
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="h-8 w-8 shrink-0 rounded-full bg-background object-cover"
      />
    );
  }
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 font-mono text-[10.5px] font-bold text-primary">
      {asset.symbol.slice(0, 3).toUpperCase()}
    </span>
  );
}

// --- assets ---------------------------------------------------------------

export function AssetsSection({
  assets,
  loading,
  failed,
  onSend,
}: {
  assets: WalletAsset[];
  loading: boolean;
  failed: boolean;
  onSend: (key: string) => void;
}) {
  return (
    <Panel title="Assets">
      <ul className="divide-y divide-border">
        {assets.map((a) => (
          <li key={a.key} className="flex items-center gap-3 py-2.5">
            <TokenIcon asset={a} />
            <div className="min-w-0 flex-1">
              <div className="truncate font-mono text-xs font-semibold text-foreground">
                {a.symbol}
              </div>
              <div className="truncate font-mono text-[10.5px] text-meta">{a.name}</div>
            </div>
            <div className="text-right">
              <div className="font-mono text-xs text-foreground">
                {formatAmount(a.balance, a.decimals)}
              </div>
              <div className="font-mono text-[10.5px] text-meta">
                {a.usd !== null ? formatUsd(a.usd) : " "}
              </div>
            </div>
            <button
              onClick={() => onSend(a.key)}
              disabled={a.balance === 0n}
              aria-label={`Send ${a.symbol}`}
              className="rounded border border-border p-1.5 text-meta hover:border-primary/50 hover:text-primary disabled:opacity-30"
            >
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
      {loading && <Loading />}
      {failed && <Failed what="your tokens" />}
      {!loading && !failed && assets.length === 1 && (
        <p className="pt-2 font-mono text-[10.5px] text-meta">No other tokens on this network.</p>
      )}
    </Panel>
  );
}

// --- NFTs -----------------------------------------------------------------

interface NftItem {
  id: string;
  token_type: string;
  value: string | null;
  image_url: string | null;
  metadata: { name?: string; image?: string } | null;
  token: {
    address?: string;
    address_hash?: string;
    name: string | null;
    symbol: string | null;
  } | null;
}

function imageOf(n: NftItem): string | null {
  const raw = n.image_url ?? n.metadata?.image ?? null;
  if (!raw) return null;
  if (raw.startsWith("ipfs://"))
    return `https://ipfs.io/ipfs/${raw.slice(7).replace(/^ipfs\//, "")}`;
  return /^https:\/\//.test(raw) ? raw : null;
}

function NftCard({ n, network }: { n: NftItem; network: string }) {
  const [broken, setBroken] = useState(false);
  const img = imageOf(n);
  const contract = n.token?.address ?? n.token?.address_hash ?? "";
  const title = n.metadata?.name ?? `${n.token?.name ?? n.token?.symbol ?? "NFT"} #${n.id}`;
  return (
    <Link
      to="/explorer/$network/token/$hash"
      params={{ network, hash: contract }}
      className="group overflow-hidden rounded border border-border bg-background transition hover:border-primary/50"
    >
      <div className="flex aspect-square items-center justify-center bg-surface">
        {img && !broken ? (
          <img
            src={img}
            alt={title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setBroken(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <ImageOff className="h-6 w-6 text-meta" />
        )}
      </div>
      <div className="p-2">
        <div className="truncate font-mono text-xs text-foreground" title={title}>
          {title}
        </div>
        <div className="truncate font-mono text-[10.5px] text-meta">
          {n.token_type}
          {n.token_type === "ERC-1155" && n.value ? ` · ×${n.value}` : ""}
        </div>
      </div>
    </Link>
  );
}

export function NftSection({ address, chainId }: { address: string; chainId: number }) {
  const q = useWalletExplorer<{ items: NftItem[] }>(
    chainId,
    `/addresses/${address}/nft?type=ERC-721,ERC-1155`,
  );
  const items = q.data?.items ?? [];
  const network = slugForChainId(chainId);
  return (
    <Panel title="NFTs">
      {q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <Failed what="your NFTs" />
      ) : items.length === 0 ? (
        <Empty>No NFTs on {chainConfig(chainId).name}.</Empty>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((n) => (
            <NftCard
              key={`${n.token?.address ?? n.token?.address_hash}-${n.id}`}
              n={n}
              network={network}
            />
          ))}
        </div>
      )}
    </Panel>
  );
}

// --- activity -------------------------------------------------------------

function ago(ts: string | null): string {
  if (!ts) return "";
  const s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(ts).toLocaleDateString();
}

export function ActivitySection({ address, chainId }: { address: string; chainId: number }) {
  const q = useWalletExplorer<{ items: ExTx[] }>(chainId, `/addresses/${address}/transactions`, {
    refetchInterval: 30_000,
  });
  const network = slugForChainId(chainId);
  const me = address.toLowerCase();
  const items = q.data?.items ?? [];
  const symbol = SUPPORTED_CHAINS.find((c) => c.id === chainId)?.nativeCurrency.symbol ?? "QIE";
  return (
    <Panel
      title="Activity"
      action={
        <Link
          to="/explorer/$network/address/$hash"
          params={{ network, hash: address }}
          className="inline-flex items-center gap-1 font-mono text-[10.5px] text-primary hover:underline"
        >
          All in Explorer <ArrowUpRight className="h-3 w-3" />
        </Link>
      }
    >
      {q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <Failed what="your activity" />
      ) : items.length === 0 ? (
        <Empty>No transactions on {chainConfig(chainId).name} yet.</Empty>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((tx) => {
            const out = tx.from?.hash.toLowerCase() === me;
            const deploy = !!tx.created_contract;
            const other = out ? (tx.to ?? tx.created_contract) : tx.from;
            const failed = tx.status === "error";
            const value = BigInt(tx.value || "0");
            const Icon = deploy ? FileCode2 : out ? ArrowUpRight : ArrowDownLeft;
            const what = deploy
              ? "Deployed a contract"
              : tx.method
                ? tx.method
                : out
                  ? "Sent"
                  : "Received";
            return (
              <li key={tx.hash}>
                <Link
                  to="/explorer/$network/tx/$hash"
                  params={{ network, hash: tx.hash }}
                  className="flex items-center gap-3 py-2.5 hover:bg-background/50"
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                      failed
                        ? "bg-danger/15 text-danger"
                        : out
                          ? "bg-primary/15 text-primary"
                          : "bg-success/15 text-success"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-xs text-foreground">
                      {what}
                      {failed && <span className="ml-1.5 text-danger">failed</span>}
                    </div>
                    <div className="truncate font-mono text-[10.5px] text-meta">
                      {other
                        ? `${out ? "to" : "from"} ${other.name ?? truncateAddress(other.hash)}`
                        : ""}
                      {tx.timestamp ? ` · ${ago(tx.timestamp)}` : ""}
                    </div>
                  </div>
                  {value > 0n && (
                    <div
                      className={`font-mono text-xs ${out ? "text-foreground" : "text-success"}`}
                    >
                      {out ? "-" : "+"}
                      {formatAmount(value, 18)} {symbol}
                    </div>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

// --- QIE ID ---------------------------------------------------------------

export function QieIdSection({ address }: { address: string }) {
  const q = useQieIdentity(address);
  const names = q.data?.names ?? [];
  const chosen = names.filter((n) => !n.free);
  const free = names.filter((n) => n.free);
  return (
    <Panel
      title="QIE ID"
      action={
        <a
          href={QIE_ID_REGISTER_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 font-mono text-[10.5px] text-primary hover:underline"
        >
          Register a name <ExternalLink className="h-3 w-3" />
        </a>
      }
    >
      {q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <Empty>{q.error instanceof Error ? q.error.message : "QIE ID could not be read."}</Empty>
      ) : (
        <div className="space-y-4">
          {chosen.length > 0 ? (
            <ul className="space-y-2">
              {chosen.map((n) => (
                <li
                  key={n.tokenId}
                  className="flex items-center justify-between rounded border border-border bg-background px-3 py-2"
                >
                  <span className="font-mono text-sm font-semibold text-foreground">{n.full}</span>
                  {n.received && (
                    <span className="font-mono text-[10.5px] text-meta">received</span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <Empty>
              This wallet has no QIE ID yet. A .qie name lets people send to you by name instead of
              by address.
            </Empty>
          )}
          {free.length > 0 && (
            <p className="font-mono text-[10.5px] text-meta">
              Also holds{" "}
              {free.length === 1
                ? "a free name QIE gave it"
                : `${free.length} free names QIE gave it`}
              : {free.map((n) => n.full).join(", ")}
            </p>
          )}
          <dl className="grid grid-cols-2 gap-3 font-mono text-xs">
            <div>
              <dt className="text-[10.5px] uppercase tracking-wider text-meta">Names held</dt>
              <dd className="text-foreground">{q.data?.nameCount ?? 0}</dd>
            </div>
            <div>
              <dt className="text-[10.5px] uppercase tracking-wider text-meta">Wallet age</dt>
              <dd className="text-foreground">
                {q.data?.walletAgeMs
                  ? `${Math.max(1, Math.floor(q.data.walletAgeMs / 86_400_000))} days`
                  : "New"}
              </dd>
            </div>
          </dl>
          <p className="font-mono text-[10.5px] text-meta">
            QIE ID lives on QIE Mainnet, whichever network is selected.
          </p>
        </div>
      )}
    </Panel>
  );
}

// --- accounts -------------------------------------------------------------

export function AccountsSection() {
  const { connector } = useAccount();
  const accounts = useBurner((s) => s.accounts);
  const switchAccount = useBurner((s) => s.switchAccount);
  const addAccount = useBurner((s) => s.addAccount);
  const renameAccount = useBurner((s) => s.renameAccount);
  const [busy, setBusy] = useState<number | "add" | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [ask, setAsk] = useState<{ run: (password: string) => Promise<void> } | null>(null);

  if (connector?.id !== "devstation-burner" || !accounts) {
    return (
      <Panel title="Accounts">
        <Empty>Accounts are managed in the wallet you connected.</Empty>
      </Panel>
    );
  }

  /** Run a change; when this browser has no session to derive from, ask for
   *  the password and run it again with it. */
  const attempt = async (key: number | "add", run: (password?: string) => Promise<void>) => {
    setBusy(key);
    try {
      await run();
    } catch (e) {
      if (e instanceof Error && e.message === PASSWORD_NEEDED) setAsk({ run });
      else toast.error(e instanceof Error ? e.message : "That did not work.");
    } finally {
      setBusy(null);
    }
  };

  const saveName = (i: number) => {
    renameAccount(i, draft);
    setEditing(null);
  };

  return (
    <Panel
      title="Accounts"
      action={
        accounts.count < MAX_ACCOUNTS && (
          <button
            onClick={() => void attempt("add", (p) => addAccount(p))}
            disabled={busy !== null}
            className="inline-flex items-center gap-1 font-mono text-[10.5px] text-primary hover:underline disabled:opacity-50"
          >
            {busy === "add" ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Plus className="h-3 w-3" />
            )}
            Add account
          </button>
        )
      }
    >
      <ul className="space-y-2">
        {Array.from({ length: accounts.count }, (_, i) => {
          const active = accounts.active === i;
          const addr = accounts.addresses[i];
          return (
            <li
              key={i}
              className={`flex items-center gap-3 rounded border px-3 py-2 ${
                active ? "border-primary/60 bg-primary/5" : "border-border bg-background"
              }`}
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/15 font-mono text-[10.5px] font-bold text-primary">
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                {editing === i ? (
                  <form
                    className="flex items-center gap-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      saveName(i);
                    }}
                  >
                    <input
                      autoFocus
                      value={draft}
                      maxLength={32}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => e.key === "Escape" && setEditing(null)}
                      aria-label="Account name"
                      className="w-full min-w-0 rounded border border-border bg-surface px-2 py-0.5 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
                    />
                    <button type="submit" aria-label="Save name" className="p-1 text-success">
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Cancel"
                      onClick={() => setEditing(null)}
                      className="p-1 text-meta"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-mono text-xs font-semibold text-foreground">
                      {accountLabel(accounts, i)}
                    </span>
                    <button
                      aria-label={`Rename ${accountLabel(accounts, i)}`}
                      onClick={() => {
                        setDraft(accounts.labels[i] ?? "");
                        setEditing(i);
                      }}
                      className="p-0.5 text-meta hover:text-foreground"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  </div>
                )}
                <div className="truncate font-mono text-[10.5px] text-meta" title={addr}>
                  {addr ? truncateAddress(addr) : "Use it once to show its address"}
                </div>
              </div>
              {active ? (
                <span className="font-mono text-[10.5px] text-primary">In use</span>
              ) : (
                <button
                  onClick={() => void attempt(i, (p) => switchAccount(i, p))}
                  disabled={busy !== null}
                  className="rounded border border-border px-2 py-1 font-mono text-[10.5px] text-muted-foreground hover:border-primary/50 hover:text-foreground disabled:opacity-50"
                >
                  {busy === i ? <Loader2 className="h-3 w-3 animate-spin" /> : "Use"}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 font-mono text-[10.5px] text-meta">
        Every account comes from the same recovery phrase, so backing up the phrase backs up all of
        them.
      </p>
      {ask && <PasswordPrompt onClose={() => setAsk(null)} run={ask.run} />}
    </Panel>
  );
}

function PasswordPrompt({
  run,
  onClose,
}: {
  run: (password: string) => Promise<void>;
  onClose: () => void;
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Enter your wallet password" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await run(password);
            onClose();
          } catch (err) {
            setError(err instanceof Error ? err.message : "That did not work.");
          } finally {
            setBusy(false);
          }
        }}
      >
        <p className="font-mono text-xs text-muted-foreground">
          The account is derived from your recovery phrase, which needs the password to open.
        </p>
        <input
          type="password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          aria-label="Password"
          className="w-full rounded border border-border bg-background px-3 py-2 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
        />
        {error && <p className="font-mono text-xs text-danger">{error}</p>}
        <button
          type="submit"
          disabled={busy || !password}
          className="flex w-full items-center justify-center gap-1.5 rounded bg-primary px-3 py-2 font-mono text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Continue
        </button>
      </form>
    </Modal>
  );
}

// --- networks -------------------------------------------------------------

export function NetworksSection() {
  const { chainId, select, walletMismatch, syncWallet } = useActiveChain();
  return (
    <Panel title="Networks">
      <ul className="space-y-2">
        {SUPPORTED_CHAINS.map((c) => {
          const cfg = chainConfig(c.id);
          const on = c.id === chainId;
          return (
            <li
              key={c.id}
              className={`rounded border px-3 py-2.5 ${on ? "border-primary/60 bg-primary/5" : "border-border bg-background"}`}
            >
              <div className="flex items-center gap-3">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${on ? "bg-success" : "bg-meta/40"}`}
                />
                <span className="flex-1 font-mono text-xs font-semibold text-foreground">
                  {cfg.name}
                </span>
                {on ? (
                  <span className="font-mono text-[10.5px] text-primary">Selected</span>
                ) : (
                  <button
                    onClick={() => select(c.id)}
                    className="rounded border border-border px-2 py-1 font-mono text-[10.5px] text-muted-foreground hover:border-primary/50 hover:text-foreground"
                  >
                    Switch
                  </button>
                )}
              </div>
              <dl className="mt-2 grid gap-1 pl-5 font-mono text-[10.5px] text-meta sm:grid-cols-[6rem_1fr]">
                <dt>Chain ID</dt>
                <dd className="text-muted-foreground">{c.id}</dd>
                <dt>Currency</dt>
                <dd className="text-muted-foreground">{c.nativeCurrency.symbol}</dd>
                <dt>RPC</dt>
                <dd className="break-all text-muted-foreground">{cfg.rpcUrl}</dd>
                <dt>Explorer</dt>
                <dd className="break-all text-muted-foreground">{cfg.explorerUrl}</dd>
              </dl>
            </li>
          );
        })}
      </ul>
      {walletMismatch && (
        <button
          onClick={() => void syncWallet().catch(() => toast.error("The wallet did not switch."))}
          className="mt-3 font-mono text-[10.5px] text-warning hover:underline"
        >
          Your wallet is on another network. Switch it to the selected one.
        </button>
      )}
    </Panel>
  );
}

// --- settings -------------------------------------------------------------

export function SettingsSection() {
  return (
    <Panel title="Wallet settings">
      <WalletProfile />
      <UnlockWindow />
    </Panel>
  );
}
