import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  createPublicClient,
  decodeFunctionData,
  erc20Abi,
  toFunctionSelector,
  type PublicClient,
} from "viem";
import { SUPPORTED_CHAINS, chainConfig, rpcTransport } from "@/lib/chains";
import { devStationMarketplaceAbi } from "@/lib/abis/devStationMarketplace";
import { contractLabelRegistryAbi } from "@/lib/abis/contractLabelRegistry";
import {
  isContractConfigured,
  labelRegistryAddress,
  marketplaceAddress,
  projectRegistryAddress,
  qusdcAddress,
} from "@/lib/contracts";
import { fetchExplorer } from "@/lib/api/explorer-fetch";
import {
  MAX_VERIFICATION_CHECKS,
  readDeployerProfile,
  readLeaderboard,
  templateCredit,
} from "@/lib/api/profile.functions";
import { explorerTxList } from "@/lib/api/explorer-txlist.server";
import { summariseMarket } from "@/lib/api/builder-market";
import { TtlCache } from "@/lib/api/ttl-cache";
import { withDeadline } from "@/lib/deadline";
import { appUrl } from "@/lib/site-hosts";

// Everything DevStation can say about one builder, on every network it runs on.
//
// One call so the dashboard renders from a single consistent snapshot instead of
// a dozen independent loading states. Every source is read on its own and may
// fail on its own: a section reports `null` (could not be read) separately from
// empty (read, and there is nothing), because "the explorer is down" and "this
// builder has no transactions" are different statements about a person.
//
// Nothing here is self-reported. Deployments come from ProjectRegistry, sales
// and tips from DevStationMarketplace events, labels from ContractLabelRegistry
// transactions, balances and activity from the chain and its explorer, and
// published apps from DevStation's own site store. Which published apps are
// shown depends on who is asking: the wallet itself (by its signed grant)
// sees all of its sites; anyone else sees only those it put on the showcase.

const input = z.object({ address: z.string().regex(/^0x[a-fA-F0-9]{40}$/) });

const ZERO = "0x0000000000000000000000000000000000000000";
const MAX_ACTIVITY_PAGES = 3;

export type Amounts = { QIE: string; QUSDC: string };

export interface BuilderDeployment {
  contractAddress: string;
  templateId: string;
  projectName: string;
  deployedAt: number;
  txHash: string;
  /** null when the explorer could not say. */
  verified: boolean | null;
}

export interface BuilderListing {
  id: number;
  name: string;
  kind: number;
  currency: number;
  model: number;
  price: string;
  sales: number;
  deploys: number;
  active: boolean;
  hidden: boolean;
  featuredUntil: number;
  createdAt: number;
}

export interface BuilderMarketEvent {
  type: "listing" | "sale" | "deploy-sale" | "tip" | "purchase";
  listingId: number;
  at: number;
  /** Smallest unit of `currency`. */
  amount: string;
  currency: "QIE" | "QUSDC";
  txHash: string;
  counterparty: string;
}

export interface BuilderChain {
  chainId: number;
  name: string;
  testnet: boolean;
  deployments: {
    total: number;
    items: BuilderDeployment[];
    verified: number;
    /** How many of the items the explorer was asked about. */
    checked: number;
    templatesPublished: number | null;
    templateDeploys: number | null;
  } | null;
  rank: { rank: number; of: number } | null;
  marketplace: {
    listings: BuilderListing[];
    sales: number;
    paidDeploys: number;
    tipsReceived: number;
    purchases: number;
    earned: Amounts;
    tips: Amounts;
    pending: Amounts;
    events: BuilderMarketEvent[];
    /** False when the event history could not be read. */
    eventsAvailable: boolean;
    /** False when `earned` and `tips` could not be totalled (the explorer did
     *  not answer): they are then 0 placeholders and must be shown as
     *  unavailable, not as "earned nothing". */
    earningsAvailable: boolean;
  } | null;
  labels: Array<{
    address: string;
    name: string;
    category: string;
    at: number;
    txHash: string;
  }> | null;
  wallet: {
    balance: string | null;
    qusdc: string | null;
    txCount: number | null;
    tokenTransfers: number | null;
    gasUsed: string | null;
    /** Recent transaction timestamps, ms, for the activity graph. */
    activity: number[];
  } | null;
}

export interface BuilderOverview {
  address: string;
  chains: BuilderChain[];
  sites: Array<{
    slug: string;
    url: string;
    createdAt: number;
    updatedAt: number;
    fileCount: number;
    bytes: number;
  }> | null;
  readAt: number;
}

const clients = new Map<number, PublicClient>();

/** One client per chain, on rpcTransport (10 s per node, no retries): viem's
 *  default waits 10 s × 3 attempts per node, far past the hosting's 30 s. */
function clientFor(chainId: number): PublicClient {
  let client = clients.get(chainId);
  if (!client) {
    const chain = SUPPORTED_CHAINS.find((c) => c.id === chainId)!;
    client = createPublicClient({ chain, transport: rpcTransport(chain) }) as PublicClient;
    clients.set(chainId, client);
  }
  return client;
}

async function explorerJson(chainId: number, path: string): Promise<Record<string, unknown>> {
  const base = chainConfig(chainId).explorerUrl.replace(/\/$/, "");
  const res = await fetchExplorer(`${base}/api/v2${path}`, {
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`explorer ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

async function readDeployments(
  chainId: number,
  address: string,
): Promise<BuilderChain["deployments"]> {
  if (!isContractConfigured(projectRegistryAddress(chainId))) return null;
  // The profile reads the registry, or rebuilds it from the wallet's
  // recordDeployment transactions when the registry cannot answer (testnet).
  const profile = await readDeployerProfile({ chainId, address });
  if (!profile.available) return null;
  const verifiedSet = profile.verifiedAddresses ? new Set(profile.verifiedAddresses) : null;
  // Deployments come newest first, and the newest were the ones checked.
  const checkedCount = verifiedSet
    ? Math.min(profile.deployments.length, MAX_VERIFICATION_CHECKS)
    : 0;
  const items: BuilderDeployment[] = profile.deployments.map((d, i) => ({
    contractAddress: d.contractAddress,
    templateId: d.templateId,
    projectName: d.projectName,
    deployedAt: Number(d.deployedAt),
    txHash: d.txHash,
    verified:
      verifiedSet && i < checkedCount ? verifiedSet.has(d.contractAddress.toLowerCase()) : null,
  }));
  return {
    total: profile.totalDeployments,
    items,
    verified: items.filter((d) => d.verified === true).length,
    checked: checkedCount,
    templatesPublished: profile.templatesAvailable ? profile.reputation.templatesPublished : null,
    templateDeploys: profile.templatesAvailable ? profile.reputation.templateDeploys : null,
  };
}

async function readRank(chainId: number, address: string): Promise<BuilderChain["rank"]> {
  if (!isContractConfigured(projectRegistryAddress(chainId))) return null;
  const board = await readLeaderboard({ chainId, limit: 100 });
  if (!board.available) return null;
  const entry = board.entries.find((e) => e.address === address.toLowerCase());
  return entry ? { rank: entry.rank, of: board.entries.length } : null;
}

async function readMarketplace(
  chainId: number,
  address: string,
): Promise<BuilderChain["marketplace"]> {
  const contract = marketplaceAddress(chainId);
  if (!isContractConfigured(contract)) return null;
  const client = clientFor(chainId);
  const wallet = address as `0x${string}`;
  const qusdc = qusdcAddress(chainId);
  const read = <T>(functionName: string, args: readonly unknown[]) =>
    bounded(
      client.readContract({
        address: contract,
        abi: devStationMarketplaceAbi,
        functionName: functionName as never,
        args: args as never,
      }) as Promise<T>,
    );

  const [ids, purchases, pendingQie, pendingUsd] = await Promise.all([
    read<readonly bigint[]>("listingsByCreator", [wallet]),
    read<readonly bigint[]>("purchasesOf", [wallet]),
    read<bigint>("pending", [ZERO, wallet]),
    isContractConfigured(qusdc) ? read<bigint>("pending", [qusdc, wallet]) : Promise.resolve(0n),
  ]);

  const mine = new Set(ids.map((id) => Number(id)));
  let listings: BuilderListing[] = [];
  if (mine.size > 0) {
    const page = await read<
      ReadonlyArray<{
        id: bigint;
        price: bigint;
        createdAt: bigint;
        featuredUntil: bigint;
        sales: bigint;
        deploys: bigint;
        kind: number;
        currency: number;
        model: number;
        active: boolean;
        hidden: boolean;
        name: string;
      }>
    >("listSummaries", [0n, 500n]);
    listings = page
      .filter((row) => mine.has(Number(row.id)))
      .map((row) => ({
        id: Number(row.id),
        name: row.name,
        kind: Number(row.kind),
        currency: Number(row.currency),
        model: Number(row.model),
        price: row.price.toString(),
        sales: Number(row.sales),
        deploys: Number(row.deploys),
        active: row.active,
        hidden: row.hidden,
        featuredUntil: Number(row.featuredUntil) * 1000,
        createdAt: Number(row.createdAt) * 1000,
      }));
  }

  // Event history from the explorer's indexed logs, read once per chain and
  // shared with the leaderboard (see marketplace-logs.server.ts). The node's
  // own eth_getLogs serves only ~10,000 blocks at a time on QIE, so asking it
  // for the whole history failed, and the failure showed as earnings of 0.
  const { marketplaceEvents, marketplacePublished } =
    await import("@/lib/api/marketplace-logs.server");
  const [published, purchased, deployed, tipped] = await Promise.all([
    marketplacePublished(chainId).catch(() => null),
    marketplaceEvents(chainId, "Purchased").catch(() => null),
    marketplaceEvents(chainId, "DeployRecorded").catch(() => null),
    marketplaceEvents(chainId, "Tipped").catch(() => null),
  ]);
  const summary = summariseMarket(address, { published, purchased, deployed, tipped });
  const zero = { QIE: "0", QUSDC: "0" };

  return {
    listings,
    // The contract's own counters stand in when the history is unavailable:
    // they are real counts, just without who or when.
    sales: summary.sales ?? listings.reduce((n, l) => n + l.sales, 0),
    paidDeploys: summary.paidDeploys ?? listings.reduce((n, l) => n + l.deploys, 0),
    tipsReceived: summary.tipsReceived ?? 0,
    purchases: purchases.length,
    earned: summary.earned ?? zero,
    tips: summary.tips ?? zero,
    pending: { QIE: pendingQie.toString(), QUSDC: pendingUsd.toString() },
    events: summary.events,
    eventsAvailable: summary.eventsAvailable,
    earningsAvailable: summary.earned !== null && summary.tips !== null,
  };
}

const SUBMIT_LABEL = toFunctionSelector(
  "submitLabel(address,string,string,string,bool)",
).toLowerCase();

async function readLabels(chainId: number, address: string): Promise<BuilderChain["labels"]> {
  const registry = labelRegistryAddress(chainId);
  if (!isContractConfigured(registry)) return null;
  const list = await explorerTxList(chainId, address);
  if (!list) return null;
  const out: NonNullable<BuilderChain["labels"]> = [];
  for (const t of list.txs) {
    if (t.to?.toLowerCase() !== registry.toLowerCase() || t.isError !== "0") continue;
    if (!(t.input ?? "").toLowerCase().startsWith(SUBMIT_LABEL)) continue;
    try {
      const decoded = decodeFunctionData({
        abi: contractLabelRegistryAbi,
        data: t.input as `0x${string}`,
      });
      if (decoded.functionName !== "submitLabel") continue;
      out.push({
        address: decoded.args[0] as string,
        name: decoded.args[1] as string,
        category: decoded.args[2] as string,
        at: Number(t.timeStamp ?? 0) * 1000,
        txHash: t.hash ?? "",
      });
    } catch {
      /* not a label this ABI can read */
    }
  }
  return out;
}

async function readWallet(chainId: number, address: string): Promise<BuilderChain["wallet"]> {
  const client = clientFor(chainId);
  const qusdc = qusdcAddress(chainId);
  const [info, counters, balance, usd] = await Promise.all([
    explorerJson(chainId, `/addresses/${address}`).catch(() => null),
    explorerJson(chainId, `/addresses/${address}/counters`).catch(() => null),
    bounded(client.getBalance({ address: address as `0x${string}` })).catch(() => null),
    isContractConfigured(qusdc)
      ? bounded(
          client.readContract({
            address: qusdc,
            abi: erc20Abi,
            functionName: "balanceOf",
            args: [address as `0x${string}`],
          }),
        ).catch(() => null)
      : Promise.resolve(null),
  ]);

  const activity: number[] = [];
  let query = "";
  for (let page = 0; page < MAX_ACTIVITY_PAGES; page++) {
    const d = await explorerJson(chainId, `/addresses/${address}/transactions${query}`).catch(
      () => null,
    );
    if (!d) break;
    for (const t of (d.items as Array<{ timestamp?: string; from?: { hash?: string } }>) ?? []) {
      // Things this wallet did, not things sent to it.
      if ((t.from?.hash ?? "").toLowerCase() !== address.toLowerCase()) continue;
      const ms = t.timestamp ? new Date(t.timestamp).getTime() : NaN;
      if (Number.isFinite(ms)) activity.push(ms);
    }
    const next = d.next_page_params as Record<string, string | number> | null | undefined;
    if (!next) break;
    query = `?${new URLSearchParams(Object.entries(next).map(([k, v]) => [k, String(v)]))}`;
  }

  if (!info && !counters && balance === null) return null;
  const num = (v: unknown) => (v === undefined || v === null ? null : Number(v));
  return {
    balance: balance !== null ? balance.toString() : ((info?.coin_balance as string) ?? null),
    qusdc: usd !== null ? (usd as bigint).toString() : null,
    txCount: num(counters?.transactions_count),
    tokenTransfers: num(counters?.token_transfers_count),
    gasUsed: (counters?.gas_usage_count as string) ?? null,
    activity,
  };
}

/**
 * A builder's published sites, as `viewer` may see them: all of them when the
 * viewer is the builder (the wallet in the request's signed grant), else only
 * the ones the builder chose to list on the showcase. An address is public; a
 * site published but never linked anywhere is not, and this overview is
 * readable by anyone.
 */
export async function builderSites(
  address: string,
  viewer: string | null,
): Promise<BuilderOverview["sites"]> {
  const { siteStore, sitesFor } = await import("@/lib/publish/sites.server");
  const store = await siteStore();
  if (!store) return null;
  let sites = await sitesFor(store, address);
  if (viewer?.toLowerCase() !== address.toLowerCase()) {
    const { appsOf } = await import("@/lib/records/apps.server");
    const shown = new Set(
      ((await appsOf(address)) ?? [])
        .filter((a) => a.showcase && a.siteId.startsWith("site-"))
        .map((a) => a.siteId.slice("site-".length)),
    );
    sites = sites.filter((s) => shown.has(s.slug));
  }
  return sites.map((s) => ({
    slug: s.slug,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    fileCount: s.fileCount,
    bytes: s.bytes,
    url: appUrl(s.slug),
  }));
}

/** The networks worth reading: any with a DevStation contract on it. */
function builderChains() {
  return SUPPORTED_CHAINS.filter(
    (c) =>
      isContractConfigured(projectRegistryAddress(c.id)) ||
      isContractConfigured(marketplaceAddress(c.id)),
  );
}

/** Longest one contract read may take. */
const READ_MS = 10_000;
/** Longest one dashboard section may take: past it the section reports
 *  "could not be read" and the rest still renders, inside the 30 s limit. */
const SECTION_MS = 20_000;
const TIMED_OUT = Symbol("timed-out");

async function bounded<T>(work: Promise<T>, ms = READ_MS): Promise<T> {
  const v = await withDeadline(work, ms, TIMED_OUT);
  if (v === TIMED_OUT) throw new Error("timed out");
  return v as T;
}

/** Dashboards are reread at most every 30 s per wallet: one load fans out to
 *  every network's contracts and explorer, and a refresh need not repeat it.
 *  Holds the chain part only: which sites are shown depends on the viewer. */
const overviews = new TtlCache<Omit<BuilderOverview, "sites">>(30_000, 200);

/** Per caller, per hour: overviews of any kind, and ones not in the cache
 *  (each of which fans out to every network's RPC and explorer). Anyone can
 *  ask for any wallet, so a loop over addresses must not become a way to
 *  spend DevStation's RPC and explorer allowance. */
export const OVERVIEW_LIMITS = { all: 600, uncached: 60 };
const HOUR_MS = 60 * 60 * 1000;

export class OverviewRateLimited extends Error {
  constructor() {
    super("Too many dashboards loaded from here. Wait a few minutes and try again.");
  }
}

/** Whether `caller` may load one more overview: one already cached costs
 *  only the first allowance, one not cached costs both. */
export async function overviewAllowed(caller: string, cached: boolean): Promise<boolean> {
  const { checkRateLimit } = await import("@/lib/rateLimit.server");
  if (!checkRateLimit(`builder-overview:${caller}`, OVERVIEW_LIMITS.all, HOUR_MS)) return false;
  return (
    cached || checkRateLimit(`builder-overview:new:${caller}`, OVERVIEW_LIMITS.uncached, HOUR_MS)
  );
}

export async function readBuilderOverview(
  address: string,
  viewer: string | null = null,
  caller?: string,
): Promise<BuilderOverview> {
  const key = address.toLowerCase();
  if (caller !== undefined && !(await overviewAllowed(caller, overviews.get(key) !== undefined)))
    throw new OverviewRateLimited();
  const settle = <T>(p: Promise<T>) => withDeadline(p, SECTION_MS, null).catch(() => null);
  const [chainPart, sites] = await Promise.all([
    overviews.getOrLoad(key, () => buildOverview(address)),
    settle(builderSites(address, viewer)),
  ]);
  return { ...chainPart, sites };
}

async function buildOverview(address: string): Promise<Omit<BuilderOverview, "sites">> {
  const settle = <T>(p: Promise<T>) => withDeadline(p, SECTION_MS, null).catch(() => null);
  const chains = await Promise.all(
    builderChains().map(async (chain): Promise<BuilderChain> => {
      const [deployments, rank, marketplace, labels, wallet] = await Promise.all([
        settle(readDeployments(chain.id, address)),
        settle(readRank(chain.id, address)),
        settle(readMarketplace(chain.id, address)),
        settle(readLabels(chain.id, address)),
        settle(readWallet(chain.id, address)),
      ]);
      return {
        chainId: chain.id,
        name: chain.name,
        testnet: chain.testnet === true,
        deployments,
        rank,
        marketplace,
        labels,
        wallet,
      };
    }),
  );
  // Mainnet first: it is where a builder's real standing is.
  chains.sort((a, b) => Number(a.testnet) - Number(b.testnet));
  return { address: address.toLowerCase(), chains, readAt: Date.now() };
}

export const getBuilderOverview = createServerFn({ method: "GET" })
  .inputValidator(input)
  .handler(async ({ data }) => {
    // Server-only modules, loaded here so none of them reaches the browser.
    const [server, limits, claims] = await Promise.all([
      import("@tanstack/react-start/server"),
      import("@/lib/rateLimit.server"),
      import("@/lib/agent-access/claims.server"),
    ]);
    const viewer = claims.ownerOf(
      claims.openClaims(claims.readCookie(server.getRequestHeader("cookie"), claims.CLAIM_COOKIE)),
    );
    const caller = limits.clientKeyFromRequest(server.getRequest());
    return readBuilderOverview(data.address, viewer, caller);
  });

// templateCredit stays exported from profile.functions for callers that only
// want the legacy registry numbers.
export { templateCredit };
