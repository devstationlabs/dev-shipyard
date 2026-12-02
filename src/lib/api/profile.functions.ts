import { withDeadline } from "@/lib/deadline";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createPublicClient, type PublicClient } from "viem";
import { SUPPORTED_CHAINS, chainConfig, qieMainnet, qieTestnet, rpcTransport } from "@/lib/chains";
import {
  dedupeDeployments,
  deploymentsFromTxs,
  registrationCounts,
} from "@/lib/api/registry-history";
import { explorerTxList } from "@/lib/api/explorer-txlist.server";
import { TtlCache } from "@/lib/api/ttl-cache";
import { projectRegistryAbi } from "@/lib/abis/projectRegistry";
import {
  marketplaceAddress,
  projectRegistryAddress,
  templateRegistryAddress,
  isContractConfigured,
} from "@/lib/contracts";
import { templateRegistryAbi } from "@/lib/abis/templateRegistry";
import { listingId } from "@/lib/marketplace/listing";
import { devStationMarketplaceAbi } from "@/lib/abis/devStationMarketplace";
import {
  newestFirst,
  reputationOverHistory,
  type DeploymentLike,
  type TemplateCredit,
} from "@/lib/reputation";
import { Tally, rankBuilders, type Activity, type BoardEntry } from "@/lib/leaderboard";
import { periodWindow, type Period } from "@/lib/hackathons";
import { fetchExplorer } from "@/lib/api/explorer-fetch";

// Developer profiles and the leaderboard, derived from on-chain facts only.
//
// Nothing here is self-reported. A profile is what ProjectRegistry says the
// wallet deployed, plus what the explorer says about those contracts' source
// verification. A developer cannot raise their own standing by editing a field,
// which is the whole point: a reputation you can type in is worthless.
//
// There is no database. The Phase 4 sketch assumed one would index deployers
// for the leaderboard; instead the leaderboard is rebuilt from the explorer's
// indexed tx list, the same source getEcosystemStats already uses for unique
// wallets. ProjectRegistry deliberately exposes no way to enumerate deployers
// (getDeployments takes an address), so the addresses must come from the
// recordDeployment transactions themselves.

const clients = new Map<number, PublicClient>();

/** One client per chain for the process, on rpcTransport: 10 s per node and
 *  no retries, so a dead node is passed over quickly. viem's default
 *  transport waits 10 s × 3 attempts per node, which on QIE's five nodes is
 *  far past the hosting's 30 s limit. */
function clientFor(chainId: number): PublicClient {
  const chain = SUPPORTED_CHAINS.find((c) => c.id === chainId) ?? qieTestnet;
  let client = clients.get(chain.id);
  if (!client) {
    client = createPublicClient({ chain, transport: rpcTransport(chain) }) as PublicClient;
    clients.set(chain.id, client);
  }
  return client;
}

/** Longest any one contract read may take before it counts as unreachable. */
const READ_MS = 10_000;
const TIMED_OUT = Symbol("timed-out");
/** `work`, rejecting once READ_MS have passed. */
async function bounded<T>(work: Promise<T>, ms = READ_MS): Promise<T> {
  const v = await withDeadline(work, ms, TIMED_OUT);
  if (v === TIMED_OUT) throw new Error("timed out");
  return v as T;
}

/** What ProjectRegistry holds for `deployer` on one chain. Read from the
 *  contract when it answers; rebuilt from the deployer's recordDeployment
 *  transactions when it does not (the testnet registry's getDeployments
 *  always reverts: see registry-history.ts). Repeat registrations of one
 *  contract are collapsed. Null only when neither source answered. */
export async function readRegistryDeployments(
  chainId: number,
  deployer: string,
): Promise<{
  deployments: RawDeployment[];
  source: "contract" | "explorer";
  partial: boolean;
} | null> {
  const registry = projectRegistryAddress(chainId);
  if (!isContractConfigured(registry))
    return { deployments: [], source: "contract", partial: false };
  try {
    const rows = (await bounded(
      clientFor(chainId).readContract({
        address: registry as `0x${string}`,
        abi: projectRegistryAbi,
        functionName: "getDeployments",
        args: [deployer as `0x${string}`],
      }),
    )) as RawDeployment[];
    return { deployments: dedupeDeployments(rows ?? []), source: "contract", partial: false };
  } catch {
    // Fall through to the transactions.
  }
  const list = await explorerTxList(chainId, deployer);
  if (!list) return null;
  return {
    deployments: deploymentsFromTxs(list.txs, registry, deployer),
    source: "explorer",
    partial: list.partial,
  };
}

/** How many contracts to ask the explorer about per profile. Verification is
 *  one request per contract, so a prolific deployer would otherwise fan out
 *  into hundreds: the rate is computed over this sample and says so. */
export const MAX_VERIFICATION_CHECKS = 40;

/** How many templates to scan when summing a creator's deploys. The registry
 *  has no per-creator aggregate, so the summaries have to be read and filtered.
 *  Well above any realistic count today; if the marketplace ever outgrows it,
 *  page rather than raise it. */
const MAX_TEMPLATE_SCAN = 200;

/** Templates this developer published, and how often others deployed them.
 *
 *  Returns null when there is no registry on the chain or it cannot be read -
 *  so "no marketplace here" never renders as "published nothing". */
export async function templateCredit(
  chainId: number,
  address: string,
): Promise<TemplateCredit | null> {
  const registry = templateRegistryAddress(chainId);
  if (!isContractConfigured(registry)) return null;
  try {
    const client = clientFor(chainId);
    const ids = (await bounded(
      client.readContract({
        address: registry as `0x${string}`,
        abi: templateRegistryAbi,
        functionName: "getTemplatesByCreator",
        args: [address as `0x${string}`],
      }),
    )) as bigint[];
    if (!ids || ids.length === 0) return { published: 0, deploys: 0 };

    // One call for every template's deploy count, then index by id: cheaper
    // than a getTemplate per id, which would also drag the full source back.
    const summaries = (await bounded(
      client.readContract({
        address: registry as `0x${string}`,
        abi: templateRegistryAbi,
        functionName: "listSummaries",
        args: [BigInt(0), BigInt(MAX_TEMPLATE_SCAN)],
      }),
    )) as [bigint[], string[], bigint[], bigint[], boolean[], string[]];

    const countById = new Map<string, number>();
    summaries[0].forEach((id, i) => countById.set(id.toString(), Number(summaries[3][i])));
    let deploys = 0;
    for (const id of ids) deploys += countById.get(id.toString()) ?? 0;
    return { published: ids.length, deploys };
  } catch {
    return null;
  }
}

/** QIE Testnet (1983) or Mainnet (1990). Anything else has nothing to read,
 *  and accepting arbitrary ids would let callers fill caches with junk keys. */
const qieChainId = z
  .number()
  .int()
  .refine((id) => id === qieTestnet.id || id === qieMainnet.id, "Unsupported chain");

const addressInput = z.object({
  chainId: qieChainId,
  address: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
});

interface RawDeployment {
  contractAddress: string;
  templateId: string;
  projectName: string;
  network: string;
  deployedAt: bigint;
  txHash: string;
}

/** Source-verification status for one contract, straight from Blockscout.
 *  Returns null, not false, when the explorer could not answer, so an
 *  unreachable explorer never reads as "this contract is unverified". */
async function verifiedOnExplorer(chainId: number, address: string): Promise<boolean | null> {
  try {
    const base = chainConfig(chainId).explorerUrl;
    const resp = await fetchExplorer(`${base}/api/v2/smart-contracts/${address}`);
    if (resp.status === 404) return false;
    if (!resp.ok) return null;
    const json = (await resp.json()) as { is_verified?: boolean };
    return json.is_verified === true;
  } catch {
    return null;
  }
}

/** A developer's deployments and reputation on one chain. Plain so other server
 *  code (the builder overview) can call it directly. */
export async function readDeployerProfile(data: { chainId: number; address: string }) {
  const registry = projectRegistryAddress(data.chainId);
  if (!isContractConfigured(registry)) {
    // No registry on this chain: say so rather than reporting an empty
    // profile, which would read as "this developer has done nothing".
    return { available: false as const, reason: "no_registry" as const };
  }

  const read = await readRegistryDeployments(data.chainId, data.address);
  if (!read) return { available: false as const, reason: "unreachable" as const };

  const deployments: DeploymentLike[] = read.deployments.map((d) => ({
    contractAddress: d.contractAddress,
    templateId: d.templateId,
    projectName: d.projectName,
    network: d.network,
    // The registry stores seconds; the app's convention is milliseconds.
    deployedAt: Number(d.deployedAt) * 1000,
    txHash: d.txHash,
  }));

  // Newest first: the verification check (one request per contract) covers
  // the newest MAX_VERIFICATION_CHECKS, and the list shown starts there too.
  const ordered = newestFirst(deployments);
  const [credit, checks] = await Promise.all([
    templateCredit(data.chainId, data.address),
    Promise.all(
      ordered
        .slice(0, MAX_VERIFICATION_CHECKS)
        .map((d) =>
          withDeadline(verifiedOnExplorer(data.chainId, d.contractAddress), READ_MS, null),
        ),
    ),
  ]);
  // If the explorer answered for nothing at all, treat verification as
  // unknown rather than reporting a rate of zero.
  const answered = checks.some((c) => c !== null);
  const verifiedSet = answered
    ? new Set(
        ordered
          .slice(0, MAX_VERIFICATION_CHECKS)
          .filter((_, i) => checks[i] === true)
          .map((d) => d.contractAddress.toLowerCase()),
      )
    : null;
  const { reputation } = reputationOverHistory(
    deployments,
    verifiedSet,
    credit,
    MAX_VERIFICATION_CHECKS,
  );

  return {
    available: true as const,
    address: data.address.toLowerCase(),
    chainId: data.chainId,
    reputation,
    /** "explorer" when the registry contract could not be read and the list
     *  was rebuilt from its transactions; `partial` when that rebuild hit its
     *  page cap, so older entries may be missing. */
    source: read.source,
    partial: read.partial,
    /** False when this chain has no template marketplace, or it could not be
     *  read. deriveReputation folds that into 0, which would otherwise read
     *  as "this developer has published nothing". */
    templatesAvailable: credit !== null,
    /** True when more contracts exist than were checked, so the UI can say
     *  the rate is over a sample rather than the whole history. */
    sampled: deployments.length > MAX_VERIFICATION_CHECKS,
    totalDeployments: deployments.length,
    /** Lowercased addresses the explorer reported as verified, or null when it
     *  could not answer. */
    verifiedAddresses: verifiedSet ? [...verifiedSet] : null,
    /** Newest first; the first MAX_VERIFICATION_CHECKS were checked. */
    deployments: ordered.slice(0, 100),
  };
}

/** A wallet's ProjectRegistry entries for the Projects page (see
 *  readRegistryDeployments). Times in milliseconds. */
export const getRegistryDeployments = createServerFn({ method: "GET" })
  .inputValidator(addressInput)
  .handler(async ({ data }) => {
    const read = await readRegistryDeployments(data.chainId, data.address);
    if (!read) return { available: false as const };
    return {
      available: true as const,
      source: read.source,
      partial: read.partial,
      deployments: read.deployments.map((d) => ({
        contractAddress: d.contractAddress,
        templateId: d.templateId,
        projectName: d.projectName,
        network: d.network,
        deployedAt: Number(d.deployedAt) * 1000,
        txHash: d.txHash,
      })),
    };
  });

export const getDeployerProfile = createServerFn({ method: "GET" })
  .inputValidator(addressInput)
  .handler(({ data }) => readDeployerProfile(data));

const leaderboardInput = z.object({
  chainId: qieChainId,
  limit: z.number().int().min(1).max(100).default(25),
  /** "all": this chain, every activity. Otherwise both QIE chains, within the
   *  period, counting only what has a date (see buildPeriodBoard). */
  period: z.enum(["all", "30d", "7d", "hackathon"]).default("all"),
});

// --- The builder leaderboard -------------------------------------------------
//
// Every source is read on its own and may fail on its own. A source that is not
// deployed on the chain contributes nothing; a source that did not answer is
// named in `missing`, so the page can say what the ranks leave out instead of
// silently ranking on less. The formula lives in src/lib/leaderboard.ts.

export type Leaderboard =
  | {
      available: true;
      chainId: number;
      entries: BoardEntry[];
      missing: Activity[];
      /** Set for a period board: what it counts, and the window. */
      period?: { since: number; until: number; counts: Activity[] };
    }
  | { available: false; reason: "unreachable" | "no_dates"; entries: BoardEntry[] };

/** Successful recordDeployment calls per wallet. `{}` when there is no
 *  registry on the chain; null when the explorer did not answer. */
async function contractCounts(
  chainId: number,
  window?: { since: number; until: number },
): Promise<Record<string, number> | null> {
  const registry = projectRegistryAddress(chainId);
  if (!isContractConfigured(registry)) return {};
  // Only successful recordDeployment calls count, and each contract once per
  // wallet: a reverted tx is not a deployment, and registering the same
  // contract again is not another one (see registrationCounts).
  const list = await explorerTxList(chainId, registry);
  return list ? registrationCounts(list.txs, registry, window) : null;
}

interface MarketRow {
  id: number;
  creator: string;
  sales: number;
  deploys: number;
  active: boolean;
  hidden: boolean;
}

/** DevStationMarketplace listings, and the wallets that run it (owner and
 *  treasury), which are DevStation rather than a builder. */
async function marketRows(chainId: number): Promise<{ rows: MarketRow[]; house: string[] } | null> {
  const contract = marketplaceAddress(chainId);
  if (!isContractConfigured(contract)) return { rows: [], house: [] };
  try {
    const client = clientFor(chainId);
    const read = { address: contract, abi: devStationMarketplaceAbi } as const;
    const [page, owner, treasury] = await Promise.all([
      client.readContract({ ...read, functionName: "listSummaries", args: [0n, 500n] }),
      client.readContract({ ...read, functionName: "owner" }),
      client.readContract({ ...read, functionName: "treasury" }),
    ]);
    return {
      rows: page.map((row) => ({
        id: Number(row.id),
        creator: row.creator.toLowerCase(),
        sales: Number(row.sales),
        deploys: Number(row.deploys),
        active: row.active,
        hidden: row.hidden,
      })),
      house: [owner.toLowerCase(), treasury.toLowerCase()],
    };
  } catch {
    return null;
  }
}

interface TemplateRow {
  id: number;
  creator: string;
  deployCount: number;
  active: boolean;
}

/** The older TemplateRegistry's listings, and its treasury. */
async function templateRows(
  chainId: number,
): Promise<{ rows: TemplateRow[]; house: string[] } | null> {
  const registry = templateRegistryAddress(chainId);
  if (!isContractConfigured(registry)) return { rows: [], house: [] };
  try {
    const client = clientFor(chainId);
    const read = { address: registry, abi: templateRegistryAbi } as const;
    const [[ids, creators, , deployCounts, actives], treasury] = await Promise.all([
      client.readContract({
        ...read,
        functionName: "listSummaries",
        args: [0n, BigInt(MAX_TEMPLATE_SCAN)],
      }),
      client.readContract({ ...read, functionName: "protocolTreasury" }),
    ]);
    return {
      rows: ids.map((id, i) => ({
        id: Number(id),
        creator: creators[i].toLowerCase(),
        deployCount: Number(deployCounts[i]),
        active: actives[i],
      })),
      house: [treasury.toLowerCase()],
    };
  } catch {
    return null;
  }
}

/** One leaderboard source, given up on after 12 s: it then counts as
 *  unreachable (listed in `missing`) instead of holding the whole board past
 *  the hosting's 30 s limit, which left the page reading forever. */
const SOURCE_MS = 12_000;
function source<T>(work: Promise<T>): Promise<T | null> {
  return withDeadline(work, SOURCE_MS, null).catch(() => null);
}

async function buildLeaderboard(data: { chainId: number; limit: number }): Promise<Leaderboard> {
  const [{ marketplaceEvents }, { readListingActivity, readPublishedAppCounts }] =
    await Promise.all([
      import("@/lib/api/marketplace-logs.server"),
      import("@/lib/api/marketplace-activity.server"),
    ]);
  const [contracts, apps, market, templates, purchased, deployed, tipped, activity] =
    await Promise.all([
      source(contractCounts(data.chainId)),
      source(readPublishedAppCounts()),
      source(marketRows(data.chainId)),
      source(templateRows(data.chainId)),
      source(marketplaceEvents(data.chainId, "Purchased")),
      source(marketplaceEvents(data.chainId, "DeployRecorded")),
      source(marketplaceEvents(data.chainId, "Tipped")),
      source(readListingActivity()),
    ]);

  const marketLive = isContractConfigured(marketplaceAddress(data.chainId));
  const sources: unknown[] = [contracts, apps, market, templates, activity];
  if (marketLive) sources.push(purchased, deployed, tipped);
  if (sources.every((s) => s === null)) {
    return { available: false, reason: "unreachable", entries: [] };
  }

  const tally = new Tally();
  for (const [wallet, n] of Object.entries(contracts ?? {})) tally.add(wallet, "contracts", n);
  for (const [wallet, n] of Object.entries(apps ?? {})) tally.add(wallet, "apps", n);

  // Listing id -> creator, for crediting clones. Hidden listings were taken
  // down by moderation and earn nothing.
  const creatorOf = new Map<string, string>();
  const shown = new Set<number>();
  for (const row of market?.rows ?? []) {
    if (row.hidden) continue;
    shown.add(row.id);
    // The activity id names the network (m-<n> Mainnet, m-<chain>-<n> else).
    creatorOf.set(listingId("market", row.id, data.chainId), row.creator);
    if (row.active) tally.add(row.creator, "listings");
  }
  for (const row of templates?.rows ?? []) {
    creatorOf.set(`t-${row.id}`, row.creator);
    if (row.active) tally.add(row.creator, "listings");
    tally.add(row.creator, "deploys", row.deployCount);
  }

  // What someone else chose. A creator buying, deploying or tipping their own
  // listing is not counted; the events say who did it, the summaries do not,
  // so the summaries are only the fallback when the explorer is down.
  const byOthers = (e: { id: number; actor: string; creator: string }) =>
    shown.has(e.id) && e.actor !== e.creator;
  if (purchased) {
    for (const e of purchased) if (byOthers(e)) tally.add(e.creator, "sales");
  } else {
    for (const row of market?.rows ?? [])
      if (!row.hidden) tally.add(row.creator, "sales", row.sales);
  }
  if (deployed) {
    for (const e of deployed) if (byOthers(e)) tally.add(e.creator, "deploys");
  } else {
    for (const row of market?.rows ?? []) {
      if (!row.hidden) tally.add(row.creator, "deploys", row.deploys);
    }
  }
  for (const e of tipped ?? []) if (byOthers(e)) tally.add(e.creator, "tips");

  // Official DevStation listings (b-…) have no creator to credit.
  for (const [id, counts] of Object.entries(activity ?? {})) {
    const creator = creatorOf.get(id);
    if (creator) tally.add(creator, "clones", counts.clone + counts.download);
  }

  const counted = tally.counts();
  for (const wallet of [...(market?.house ?? []), ...(templates?.house ?? [])]) {
    delete counted[wallet];
  }

  const missing: Activity[] = [];
  if (contracts === null) missing.push("contracts");
  if (apps === null) missing.push("apps");
  if (market === null || templates === null) missing.push("listings");
  if (marketLive && purchased === null && market === null) missing.push("sales");
  if (templates === null || (marketLive && deployed === null && market === null)) {
    missing.push("deploys");
  }
  if (marketLive && tipped === null) missing.push("tips");
  if (activity === null) missing.push("clones");

  return {
    available: true,
    chainId: data.chainId,
    entries: rankBuilders(counted, data.limit),
    missing,
  };
}

/** Both QIE chains, within a window, counting what has a date: contracts
 *  recorded, apps published, and sales, deploys and tips by others. Listings
 *  and clones have no date to place them in a period, so they are left out,
 *  and the page says so. */
async function buildPeriodBoard(
  window: { since: number; until: number },
  limit: number,
): Promise<Leaderboard> {
  const [{ marketplaceEvents }, { readPublishedAppCounts }] = await Promise.all([
    import("@/lib/api/marketplace-logs.server"),
    import("@/lib/api/marketplace-activity.server"),
  ]);
  const chains = [qieTestnet.id, qieMainnet.id];
  const inWindow = (at?: number) => at !== undefined && at >= window.since && at < window.until;
  const [apps, ...perChain] = await Promise.all([
    source(readPublishedAppCounts(window)),
    ...chains.map(async (chainId) => {
      const [contracts, market, purchased, deployed, tipped] = await Promise.all([
        source(contractCounts(chainId, window)),
        source(marketRows(chainId)),
        source(marketplaceEvents(chainId, "Purchased")),
        source(marketplaceEvents(chainId, "DeployRecorded")),
        source(marketplaceEvents(chainId, "Tipped")),
      ]);
      return { contracts, market, purchased, deployed, tipped };
    }),
  ]);
  if (perChain.every((c) => c.contracts === null) && apps === null) {
    return { available: false, reason: "unreachable", entries: [] };
  }
  const tally = new Tally();
  const house = new Set<string>();
  for (const [wallet, n] of Object.entries(apps ?? {})) tally.add(wallet, "apps", n);
  for (const c of perChain) {
    for (const [wallet, n] of Object.entries(c.contracts ?? {})) tally.add(wallet, "contracts", n);
    const shown = new Set((c.market?.rows ?? []).filter((r) => !r.hidden).map((r) => r.id));
    for (const w of c.market?.house ?? []) house.add(w);
    const byOthers = (e: { id: number; actor: string; creator: string; at?: number }) =>
      shown.has(e.id) && e.actor !== e.creator && inWindow(e.at);
    for (const e of c.purchased ?? []) if (byOthers(e)) tally.add(e.creator, "sales");
    for (const e of c.deployed ?? []) if (byOthers(e)) tally.add(e.creator, "deploys");
    for (const e of c.tipped ?? []) if (byOthers(e)) tally.add(e.creator, "tips");
  }
  const counted = tally.counts();
  for (const wallet of house) delete counted[wallet];
  const missing: Activity[] = [];
  if (perChain.some((c) => c.contracts === null)) missing.push("contracts");
  if (apps === null) missing.push("apps");
  return {
    available: true,
    chainId: 0,
    entries: rankBuilders(counted, limit),
    missing,
    period: { ...window, counts: ["contracts", "apps", "sales", "deploys", "tips"] },
  };
}

/** Boards are built once at the largest size anyone may ask for and cut down
 *  per request, so the cache holds one entry per chain and period (at most
 *  2 chains × 4 periods) whatever limits callers pass. */
const BOARD_SIZE = 100;
const boards = new TtlCache<Leaderboard>(60_000, 16);

/** The builder leaderboard for one chain, cached for a minute: it reads the
 *  explorer, two contracts and the runner, and the page does not need it fresher. */
export async function readLeaderboard(data: {
  chainId: number;
  limit: number;
  period?: Period;
}): Promise<Leaderboard> {
  const period = data.period ?? "all";
  if (!isSupportedChain(data.chainId)) {
    return { available: false, reason: "unreachable", entries: [] };
  }
  // A period board spans both chains, so it does not depend on chainId.
  const key = period === "all" ? `${data.chainId}:all` : `both:${period}`;
  const full = await boards.getOrLoad(
    key,
    async (): Promise<Leaderboard> => {
      if (period === "all") return buildLeaderboard({ chainId: data.chainId, limit: BOARD_SIZE });
      const window = periodWindow(period);
      return window
        ? buildPeriodBoard(window, BOARD_SIZE)
        : { available: false, reason: "no_dates", entries: [] };
    },
    (v) => v.available,
  );
  return { ...full, entries: full.entries.slice(0, data.limit) };
}

/** QIE Testnet or Mainnet: the only chains with anything to read. */
function isSupportedChain(chainId: number): boolean {
  return SUPPORTED_CHAINS.some((c) => c.id === chainId);
}

export const getLeaderboard = createServerFn({ method: "GET" })
  .inputValidator(leaderboardInput)
  .handler(({ data }) => readLeaderboard(data));
