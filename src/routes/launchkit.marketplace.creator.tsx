import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { formatEther } from "viem";
import { useAccount } from "wagmi";
import { toast } from "sonner";
import { Coins, Eye, EyeOff, Loader2, Plus, Star, Wallet } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { useMarketplace, type MarketSummary } from "@/hooks/useMarketplace";
import { useTemplateRegistry } from "@/hooks/useTemplateRegistry";
import { RepricePanel } from "@/components/marketplace/RepricePanel";
import {
  EmptyState,
  KindBadge,
  MarketNav,
  NetworkBadge,
  PriceTag,
  StatTile,
} from "@/components/marketplace/ui";
import {
  formatAmount,
  formatPrice,
  listingId,
  parsePrice,
  splitSale,
  type Currency,
} from "@/lib/marketplace/listing";
import { MARKET_CHAIN_IDS, networkFullName } from "@/lib/marketplace/networks";
import { txErrorMessage } from "@/lib/web3/tx-error";

export const Route = createFileRoute("/launchkit/marketplace/creator")({
  head: () => ({ meta: [{ title: "Earnings: DevStation Marketplace" }] }),
  component: CreatorPage,
});

type Run = (label: string, fn: () => Promise<unknown>, done: string) => Promise<void>;

// A creator's listings and payouts on every network. Each network's
// marketplace keeps its own balances and listings, so each gets its own
// section: withdrawing, repricing and featuring there are writes on that
// network (the wallet is asked to switch first when it is elsewhere).
function CreatorPage() {
  const { address } = useAccount();
  const legacy = useTemplateRegistry();
  const [busy, setBusy] = useState<string | null>(null);

  const run: Run = async (label, fn, done) => {
    setBusy(label);
    try {
      await fn();
      toast.success(done);
    } catch (e) {
      toast.error(txErrorMessage(e, "That failed."));
    } finally {
      setBusy(null);
    }
  };

  if (!address) {
    return (
      <Layout>
        <EmptyState icon={Wallet} title="Connect a wallet" />
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-[11px] text-meta">
          Listings and payouts on every network this wallet sells on
        </p>
        <Link
          to="/launchkit/marketplace/sell"
          className="inline-flex items-center gap-1.5 rounded bg-primary px-3 py-1.5 font-mono text-xs font-bold text-primary-foreground hover:bg-primary-hover"
        >
          <Plus className="h-3.5 w-3.5" /> New listing
        </Link>
      </div>

      {legacy.earnings > 0n && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface p-3">
          <span className="font-mono text-xs text-foreground">
            {formatEther(legacy.earnings)} QIE from older listings
          </span>
          <button
            onClick={() =>
              void run("legacy", () => legacy.withdraw(), "Withdrawn").then(() =>
                legacy.refetchEarnings(),
              )
            }
            disabled={busy === "legacy"}
            className="rounded border border-border px-3 py-1.5 font-mono text-xs text-foreground hover:border-primary hover:text-primary disabled:opacity-50"
          >
            {busy === "legacy" ? "Withdrawing…" : "Withdraw"}
          </button>
        </div>
      )}

      {MARKET_CHAIN_IDS.map((chainId) => (
        <NetworkSection key={chainId} chainId={chainId} busy={busy} run={run} />
      ))}
    </Layout>
  );
}

function NetworkSection({
  chainId,
  busy,
  run,
}: {
  chainId: number;
  busy: string | null;
  run: Run;
}) {
  const market = useMarketplace(chainId);

  const mine = useMemo(() => {
    const ids = new Set(market.mine);
    return market.summaries.filter((s) => ids.has(s.id));
  }, [market.mine, market.summaries]);

  const gross = useMemo(() => {
    const total: Record<Currency, bigint> = { QIE: 0n, QUSDC: 0n };
    for (const s of mine) {
      total[s.currency] += splitSale(s.price * BigInt(s.sales + s.deploys)).creator;
    }
    return total;
  }, [mine]);

  const refresh = () => {
    void market.refetchEarnings();
    void market.refetchSummaries();
    void market.refetchMine();
  };

  if (!market.configured) return null;
  const name = networkFullName(chainId);
  const empty = mine.length === 0 && market.earnings.QIE === 0n && market.earnings.QUSDC === 0n;

  return (
    <section className="space-y-3">
      <h2 className="flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider text-foreground">
        {name}
        <NetworkBadge chainId={chainId} />
      </h2>
      {empty ? (
        <div className="flex items-center gap-2 rounded-lg border border-dashed border-border bg-surface/50 px-4 py-3 font-mono text-[11px] text-muted-foreground">
          <Coins className="h-3.5 w-3.5 text-meta" /> Nothing listed or earned on {name} yet
        </div>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-3">
            <EarningTile
              label="Ready to withdraw"
              amount={market.earnings.QIE}
              currency="QIE"
              busy={busy === `w-${chainId}-QIE`}
              onWithdraw={() =>
                void run(
                  `w-${chainId}-QIE`,
                  () => market.withdraw("QIE"),
                  "Withdrawn to your wallet",
                ).then(refresh)
              }
            />
            {market.qusdcAvailable && (
              <EarningTile
                label="Ready to withdraw"
                amount={market.earnings.QUSDC}
                currency="QUSDC"
                busy={busy === `w-${chainId}-QUSDC`}
                onWithdraw={() =>
                  void run(
                    `w-${chainId}-QUSDC`,
                    () => market.withdraw("QUSDC"),
                    "Withdrawn to your wallet",
                  ).then(refresh)
                }
              />
            )}
            <StatTile
              label="Earned, all time"
              value={
                <span className="text-base">
                  {formatAmount(gross.QIE, "QIE")} QIE
                  {market.qusdcAvailable && ` · ${formatAmount(gross.QUSDC, "QUSDC")} QUSDC`}
                </span>
              }
            />
          </div>
          <RepricePanel chainId={chainId} onDone={refresh} />
          {mine.length === 0 ? (
            <EmptyState icon={Coins} title={`No listings on ${name}`} />
          ) : (
            <div className="space-y-3">
              {mine.map((listing) => (
                <ListingRow
                  key={`${listing.chainId}:${listing.id}`}
                  listing={listing}
                  busy={busy}
                  run={run}
                  onDone={refresh}
                />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <MarketNav active="creator" />
      <PageHeader
        breadcrumb={["DevStation", "Marketplace", "Earnings"]}
        title="Earnings"
        subtitle="Sales, payouts and listings"
      />
      <div className="space-y-6 px-5 py-6 sm:px-8 lg:px-12">{children}</div>
    </div>
  );
}

function EarningTile({
  label,
  amount,
  currency,
  busy,
  onWithdraw,
}: {
  label: string;
  amount: bigint;
  currency: Currency;
  busy: boolean;
  onWithdraw: () => void;
}) {
  return (
    <div className="flex items-end justify-between gap-3 rounded-lg border border-border bg-surface p-4">
      <div>
        <div className="font-mono text-[10.5px] uppercase tracking-wider text-meta">
          {label} · {currency}
        </div>
        <div className="mt-1 font-mono text-2xl font-bold text-foreground">
          {formatAmount(amount, currency)} <span className="text-sm text-meta">{currency}</span>
        </div>
      </div>
      <button
        onClick={onWithdraw}
        disabled={busy || amount === 0n}
        className="inline-flex items-center gap-1.5 rounded bg-primary px-3 py-2 font-mono text-xs font-bold text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
      >
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Wallet className="h-3.5 w-3.5" />
        )}
        Withdraw
      </button>
    </div>
  );
}

function ListingRow({
  listing,
  busy,
  run,
  onDone,
}: {
  listing: MarketSummary;
  busy: string | null;
  run: Run;
  onDone: () => void;
}) {
  const market = useMarketplace(listing.chainId);
  const [priceInput, setPriceInput] = useState(
    formatAmount(listing.price, listing.currency).replace(/,/g, ""),
  );
  const [days, setDays] = useState(7);
  const perDay = market.featuredPrices[listing.currency];
  const featuredLeft = listing.featuredUntil > Date.now();
  // Listing numbers repeat across networks: busy states name the network too.
  const key = `${listing.chainId}-${listing.id}`;

  const save = (active: boolean) =>
    run(
      `save-${key}`,
      async () => {
        const price = parsePrice(priceInput, listing.currency);
        if (price === null) throw new Error(`Enter a price in ${listing.currency}.`);
        const full = await market.fetchListing(listing.id);
        await market.update(listing.id, price, active, full?.metadata ?? {});
      },
      active === listing.active ? "Price saved" : active ? "Listed again" : "Unlisted",
    ).then(onDone);

  return (
    <div className="rounded-lg border border-border bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <KindBadge kind={listing.kind} />
            {!listing.active && (
              <span className="font-mono text-[10.5px] uppercase text-warning">Unlisted</span>
            )}
            {listing.hidden && (
              <span className="font-mono text-[10.5px] uppercase text-danger">Taken down</span>
            )}
            {featuredLeft && (
              <span className="inline-flex items-center gap-1 font-mono text-[10.5px] uppercase text-primary">
                <Star className="h-3 w-3" /> Featured until{" "}
                {new Date(listing.featuredUntil).toLocaleDateString()}
              </span>
            )}
          </div>
          <Link
            to="/launchkit/marketplace/$listingId"
            params={{ listingId: listingId("market", listing.id, listing.chainId) }}
            className="mt-2 block truncate font-mono text-sm font-bold text-foreground hover:text-primary"
          >
            {listing.name}
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-3 font-mono text-[11px] text-meta">
            <PriceTag item={listing} />
            <span>{listing.sales} sales</span>
            {listing.model === "per-deploy" && <span>{listing.deploys} deploys</span>}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded border border-border bg-background">
            <input
              value={priceInput}
              onChange={(e) => setPriceInput(e.target.value)}
              inputMode="decimal"
              className="w-24 bg-transparent px-2 py-1.5 font-mono text-xs text-foreground focus:outline-none"
              aria-label="Price"
            />
            <span className="px-2 font-mono text-[10.5px] text-meta">{listing.currency}</span>
          </div>
          <button
            onClick={() => void save(listing.active)}
            disabled={busy === `save-${key}`}
            className="rounded border border-border px-2.5 py-1.5 font-mono text-xs text-foreground hover:border-primary hover:text-primary disabled:opacity-50"
          >
            Save price
          </button>
          <button
            onClick={() => void save(!listing.active)}
            disabled={busy === `save-${key}`}
            className="inline-flex items-center gap-1 rounded border border-border px-2.5 py-1.5 font-mono text-xs text-muted-foreground hover:border-primary hover:text-primary disabled:opacity-50"
          >
            {listing.active ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
            {listing.active ? "Unlist" : "List"}
          </button>
        </div>
      </div>

      {listing.active && !listing.hidden && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <Star className="h-3.5 w-3.5 text-primary" />
          <span className="font-mono text-[11px] text-muted-foreground">Feature for</span>
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="rounded border border-border bg-background px-2 py-1 font-mono text-xs text-foreground"
          >
            {[1, 3, 7, 14, 30].map((d) => (
              <option key={d} value={d}>
                {d} {d === 1 ? "day" : "days"}
              </option>
            ))}
          </select>
          <span className="font-mono text-[11px] text-meta">
            {perDay > 0n
              ? `= ${formatPrice(perDay * BigInt(days), listing.currency)}`
              : "(not open yet)"}
          </span>
          <button
            onClick={() =>
              void run(
                `feature-${key}`,
                () => market.feature(listing, days),
                `Featured for ${days} days`,
              ).then(onDone)
            }
            disabled={perDay === 0n || busy === `feature-${key}`}
            className="ml-auto inline-flex items-center gap-1.5 rounded bg-primary/15 px-3 py-1.5 font-mono text-xs font-bold text-primary hover:bg-primary/25 disabled:opacity-40"
          >
            {busy === `feature-${key}` && <Loader2 className="h-3 w-3 animate-spin" />}
            Feature it
          </button>
        </div>
      )}
    </div>
  );
}
