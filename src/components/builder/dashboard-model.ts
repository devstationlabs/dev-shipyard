// The builder dashboard's numbers, worked out from the server's overview.
//
// Pure (no React), so the rules are unit-tested: what counts, how duplicates
// are folded, and how a builder's standing is scored, which is the same
// formula the leaderboard ranks with (lib/leaderboard.ts), so the dashboard
// and the leaderboard can never disagree about anyone's tier.

import { devstationExplorerBase, slugForChainId } from "@/lib/explorer/network";
import { formatAmount, listingId, type Currency } from "@/lib/marketplace/listing";
import { builderPoints, tierForPoints, type ActivityCounts } from "@/lib/leaderboard";
import type { Tier } from "@/lib/reputation";
import type { ActivityEvent } from "@/lib/builder/activity";
import type { BuilderChain, BuilderOverview } from "@/lib/api/builder.functions";

export type Deployment = NonNullable<BuilderChain["deployments"]>["items"][number] & {
  chainId: number;
  chain: string;
  testnet: boolean;
};
export type Listing = NonNullable<BuilderChain["marketplace"]>["listings"][number] & {
  chainId: number;
  chain: string;
  testnet: boolean;
};
export type Label = NonNullable<BuilderChain["labels"]>[number] & {
  chainId: number;
  chain: string;
};

export interface Standing {
  points: number;
  tier: Tier;
  next: { tier: Tier; at: number } | null;
  /** 0-1 progress from this tier's floor to the next. */
  progress: number;
  rank: { rank: number; of: number } | null;
}

export interface Model {
  contracts: number;
  verified: number;
  checked: number;
  templatesUsed: number;
  templateDeploys: number;
  networksActive: string[];
  deployments: Deployment[];
  listings: Listing[];
  activeListings: number;
  sales: number;
  paidDeploys: number;
  tipsReceived: number;
  purchases: number;
  earnedMainnet: Record<Currency, bigint>;
  /** False when a mainnet marketplace's earnings could not be totalled:
   *  earnedMainnet then leaves them out and must not be shown as a total. */
  earningsAvailable: boolean;
  pendingMainnet: Record<Currency, bigint>;
  labels: Label[];
  txCount: number | null;
  walletActivity: number[];
  incomingMarketTimes: number[];
  events: ActivityEvent[];
  standing: Standing;
  balances: Array<{ chain: string; testnet: boolean; native: string | null; qusdc: string | null }>;
}

const TIER_FLOORS: Array<{ tier: Tier; min: number }> = [
  { tier: "newcomer", min: 0 },
  { tier: "builder", min: 20 },
  { tier: "regular", min: 60 },
  { tier: "veteran", min: 120 },
];

/** Points, tier and progress, by the leaderboard's formula. */
export function standingFor(
  counts: Partial<ActivityCounts>,
  rank: Standing["rank"] = null,
): Standing {
  const points = builderPoints(counts);
  const tier = tierForPoints(points);
  const index = TIER_FLOORS.findIndex((t) => t.tier === tier);
  const floor = TIER_FLOORS[index];
  const next = TIER_FLOORS[index + 1] ?? null;
  return {
    points,
    tier,
    next: next ? { tier: next.tier, at: next.min } : null,
    progress: next ? Math.min(1, (points - floor.min) / (next.min - floor.min)) : 1,
    rank,
  };
}

export function summarize(data: BuilderOverview): Model {
  const deployments: Deployment[] = [];
  const listings: Listing[] = [];
  const labels: Label[] = [];
  const events: ActivityEvent[] = [];
  const earnedMainnet: Record<Currency, bigint> = { QIE: 0n, QUSDC: 0n };
  let earningsAvailable = true;
  const pendingMainnet: Record<Currency, bigint> = { QIE: 0n, QUSDC: 0n };
  let contracts = 0;
  let verified = 0;
  let checked = 0;
  let templateDeploys = 0;
  let sales = 0;
  let paidDeploys = 0;
  let tipsReceived = 0;
  let purchases = 0;
  let txCount: number | null = null;
  const walletActivity: number[] = [];
  const incomingMarketTimes: number[] = [];
  const networksActive = new Set<string>();
  const balances: Model["balances"] = [];
  // Standing is a mainnet figure, exactly as the leaderboard counts it.
  const mainnetCounts: Partial<ActivityCounts> = { apps: data.sites?.length ?? 0 };
  let mainnetRank: Standing["rank"] = null;

  for (const c of data.chains) {
    const explorer = devstationExplorerBase(slugForChainId(c.chainId));
    const deployedHere = new Map<string, string>();

    if (c.deployments) {
      contracts += c.deployments.total;
      verified += c.deployments.verified;
      checked += c.deployments.checked;
      templateDeploys += c.deployments.templateDeploys ?? 0;
      if (c.deployments.total > 0) networksActive.add(c.name);
      if (!c.testnet) {
        mainnetCounts.contracts = c.deployments.total;
        mainnetCounts.deploys = (mainnetCounts.deploys ?? 0) + (c.deployments.templateDeploys ?? 0);
      }
      for (const d of c.deployments.items) {
        deployments.push({ ...d, chainId: c.chainId, chain: c.name, testnet: c.testnet });
        deployedHere.set(d.contractAddress.toLowerCase(), (d.projectName || "").toLowerCase());
        events.push({
          kind: "deploy",
          at: d.deployedAt,
          title: `Deployed ${d.projectName || "a contract"}`,
          detail: `${d.templateId || "custom"} · ${c.name}`,
          href: `${explorer}/address/${d.contractAddress}`,
          external: true,
          chainId: c.chainId,
          key: d.txHash,
        });
      }
    }

    if (c.marketplace) {
      const m = c.marketplace;
      sales += m.sales;
      paidDeploys += m.paidDeploys;
      tipsReceived += m.tipsReceived;
      purchases += m.purchases;
      if (m.listings.length > 0) networksActive.add(c.name);
      if (!c.testnet) {
        // Absent on overviews from before the flag existed: those were
        // totalled or failed loudly, so treat them as available.
        if (m.earningsAvailable === false) earningsAvailable = false;
        earnedMainnet.QIE += BigInt(m.earned.QIE) + BigInt(m.tips.QIE);
        earnedMainnet.QUSDC += BigInt(m.earned.QUSDC) + BigInt(m.tips.QUSDC);
        pendingMainnet.QIE += BigInt(m.pending.QIE);
        pendingMainnet.QUSDC += BigInt(m.pending.QUSDC);
        mainnetCounts.listings = m.listings.filter((l) => l.active && !l.hidden).length;
        mainnetCounts.sales = m.sales;
        mainnetCounts.deploys = (mainnetCounts.deploys ?? 0) + m.paidDeploys;
        mainnetCounts.tips = m.tipsReceived;
      }
      const nameOf = new Map(m.listings.map((l) => [l.id, l.name]));
      for (const l of m.listings) {
        listings.push({ ...l, chainId: c.chainId, chain: c.name, testnet: c.testnet });
      }
      for (const e of m.events) {
        const listing = nameOf.get(e.listingId) ?? `listing #${e.listingId}`;
        const amount =
          BigInt(e.amount) > 0n
            ? `${formatAmount(BigInt(e.amount), e.currency)} ${e.currency}`
            : "";
        if (e.type === "sale" || e.type === "deploy-sale" || e.type === "tip") {
          incomingMarketTimes.push(e.at);
        }
        events.push({
          kind: e.type,
          at: e.at,
          title:
            e.type === "listing"
              ? `Listed ${listing}`
              : e.type === "sale"
                ? `Sold ${listing}`
                : e.type === "deploy-sale"
                  ? `${listing} deployed by a buyer`
                  : e.type === "tip"
                    ? `Tipped on ${listing}`
                    : `Bought ${listing}`,
          detail: [amount, c.testnet ? c.name : ""].filter(Boolean).join(" · "),
          counterparty: e.type === "listing" ? undefined : e.counterparty,
          href: `/launchkit/marketplace/${listingId("market", e.listingId, c.chainId)}`,
          chainId: c.chainId,
          key: `${e.txHash}:${e.type}`,
        });
      }
    }

    if (c.labels) {
      // Newest first, one entry per contract: renaming a label twice is one
      // contract with one current name, not two items in a list.
      const latest = new Map<string, NonNullable<BuilderChain["labels"]>[number]>();
      for (const l of [...c.labels].sort((a, b) => b.at - a.at)) {
        const key = l.address.toLowerCase();
        if (!latest.has(key)) latest.set(key, l);
      }
      for (const l of latest.values()) {
        labels.push({ ...l, chainId: c.chainId, chain: c.name });
        // A deploy is auto-labelled with its project name: that is the deploy,
        // already in the feed, not a second thing the builder did.
        const deployedAs = deployedHere.get(l.address.toLowerCase());
        if (deployedAs !== undefined && deployedAs === l.name.toLowerCase()) continue;
        events.push({
          kind: "label",
          at: l.at,
          title: `Labeled ${l.name}`,
          detail: `${l.category} · ${c.name}`,
          href: `${explorer}/address/${l.address}`,
          external: true,
          chainId: c.chainId,
          key: l.txHash,
        });
      }
    }

    if (!c.testnet && c.rank) mainnetRank = c.rank;

    if (c.wallet) {
      balances.push({
        chain: c.name,
        testnet: c.testnet,
        native: c.wallet.balance,
        qusdc: c.wallet.qusdc,
      });
      if (!c.testnet) txCount = c.wallet.txCount;
      walletActivity.push(...c.wallet.activity);
    }
  }

  return {
    contracts,
    verified,
    checked,
    templatesUsed: new Set(deployments.map((d) => d.templateId).filter(Boolean)).size,
    templateDeploys,
    networksActive: [...networksActive],
    deployments: deployments.sort((a, b) => b.deployedAt - a.deployedAt),
    listings: listings.sort((a, b) => b.createdAt - a.createdAt),
    activeListings: listings.filter((l) => l.active && !l.hidden).length,
    sales,
    paidDeploys,
    tipsReceived,
    purchases,
    earnedMainnet,
    earningsAvailable,
    pendingMainnet,
    labels: labels.sort((a, b) => b.at - a.at),
    txCount,
    walletActivity,
    incomingMarketTimes,
    events,
    standing: standingFor(mainnetCounts, mainnetRank),
    balances: balances.sort((a, b) => Number(a.testnet) - Number(b.testnet)),
  };
}
