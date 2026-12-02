import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createPublicClient, formatUnits, decodeFunctionData, type PublicClient } from "viem";
import { qieTestnet, qieMainnet, SUPPORTED_CHAINS, rpcTransport } from "@/lib/chains";
import { projectRegistryAbi } from "@/lib/abis/projectRegistry";
import { contractLabelRegistryAbi } from "@/lib/abis/contractLabelRegistry";
import {
  labelRegistryAddress,
  projectRegistryAddress,
  isContractConfigured,
} from "@/lib/contracts";
import { explorerTxList } from "@/lib/api/explorer-txlist.server";
import { registryIndex, type IndexedDeployment } from "@/lib/api/registry-index.server";
import { registrations, type ExplorerTx } from "@/lib/api/registry-history";
import { TtlCache } from "@/lib/api/ttl-cache";
import { withDeadline } from "@/lib/deadline";
import { contractCreators } from "@/lib/labels/creators";

const clients = new Map<number, PublicClient>();

function clientFor(chainId: number): PublicClient {
  const chain = SUPPORTED_CHAINS.find((c) => c.id === chainId) ?? qieTestnet;
  // Every RPC the chain lists, in order (QIE Testnet's rpc1 has been down for
  // days while the chain kept running), on rpcTransport: 10 s per node and no
  // retries, instead of viem's 10 s × 3 per node, which on five nodes ran far
  // past the hosting's 30 s limit.
  let client = clients.get(chain.id);
  if (!client) {
    client = createPublicClient({ chain, transport: rpcTransport(chain) }) as PublicClient;
    clients.set(chain.id, client);
  }
  return client;
}

const READ_MS = 10_000;
const TIMED_OUT = Symbol("timed-out");
/** `work`, rejecting after `ms`. */
async function bounded<T>(work: Promise<T>, ms = READ_MS): Promise<T> {
  const v = await withDeadline(work, ms, TIMED_OUT);
  if (v === TIMED_OUT) throw new Error("timed out");
  return v as T;
}

/** QIE Testnet or Mainnet: nothing else has a DevStation contract. */
const qieChainId = z
  .number()
  .int()
  .refine((id) => id === qieTestnet.id || id === qieMainnet.id, "Unsupported chain");

/** The registry's transactions, or null when the explorer did not answer.
 *  Only DevStation's own registries are scanned: callers pass the address,
 *  and accepting any address would let anyone use this server to page
 *  through the explorer (and fill its cache) for arbitrary contracts. */
async function registryTxs(
  chainId: number,
  registry: string,
  kind: "project" | "label" = "project",
): Promise<ExplorerTx[] | null> {
  const ours = kind === "project" ? projectRegistryAddress(chainId) : labelRegistryAddress(chainId);
  if (!isContractConfigured(ours) || ours.toLowerCase() !== registry.toLowerCase()) return [];
  const list = await explorerTxList(chainId, registry);
  return list ? list.txs : null;
}

// Groups a chain id by FAMILY (testnet + mainnet of the same chain share a
// key): used so "unique wallets" is deduped within a family (a wallet that
// deployed on both QIE testnet and QIE mainnet is one QIE user) without
// merging unrelated ecosystems together. Falls back to the chain id itself
// for anything not explicitly mapped, so an unmapped chain just never dedupes
// with another instead of erroring.
const CHAIN_FAMILY: Record<number, string> = {
  [qieTestnet.id]: "qie",
  [qieMainnet.id]: "qie",
};

const chainInput = z.object({ chainId: qieChainId.optional() });

// Live network status: block height + gas price from the QIE RPC.
export const getNetworkStatus = createServerFn({ method: "GET" })
  .inputValidator(chainInput)
  .handler(async ({ data }) => {
    const chainId = data.chainId ?? qieTestnet.id;
    try {
      const client = clientFor(chainId);
      const [blockNumber, gasPrice] = await Promise.all([
        bounded(client.getBlockNumber()),
        bounded(client.getGasPrice()),
      ]);
      return {
        status: "online" as const,
        chainId,
        blockNumber: Number(blockNumber),
        gasPrice: gasPrice.toString(),
        gasPriceGwei: Number(formatUnits(gasPrice, 9)),
      };
    } catch (error) {
      return {
        status: "offline" as const,
        chainId,
        error: error instanceof Error ? error.message : "RPC unreachable",
        blockNumber: 0,
        gasPriceGwei: 0,
      };
    }
  });

// Native-coin price + 24h change, per chain family. QIE's Blockscout /stats
// returns coin_price_change_percentage: null, so the explorer can't show a
// change like Etherscan does for ETH; CoinGecko has it (coin id "qie"), so we
// fetch price + 24h move server-side as a fallback there. Chains with no known
// CoinGecko listing return ok:false and the UI falls back to Blockscout's own
// coin_price field.
const COINGECKO_ID_BY_CHAIN: Record<number, string> = {
  [qieTestnet.id]: "qie",
  [qieMainnet.id]: "qie",
};

const priceInput = z.object({ chainId: qieChainId });

/** CoinGecko answers slowly and rate-limits hard: every visitor's explorer
 *  page asked it on each load, with no timeout. One answer per coin is now
 *  kept (price a minute, history an hour) and a slow answer is abandoned. */
const COINGECKO_TIMEOUT_MS = 8_000;
const priceCache = new TtlCache<Awaited<ReturnType<typeof fetchPrice>>>(60_000, 8);
const historyCache = new TtlCache<Awaited<ReturnType<typeof fetchHistory>>>(3_600_000, 8);

async function fetchPrice(coinId: string) {
  try {
    const url = `https://api.coingecko.com/api/v3/simple/price?ids=${coinId}&vs_currencies=usd&include_24hr_change=true&include_market_cap=true`;
    const resp = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(COINGECKO_TIMEOUT_MS),
    });
    if (!resp.ok) return { ok: false as const };
    const json = (await resp.json()) as Record<
      string,
      { usd?: number; usd_24h_change?: number; usd_market_cap?: number } | undefined
    >;
    const q = json[coinId];
    if (!q || typeof q.usd !== "number") return { ok: false as const };
    return {
      ok: true as const,
      usd: q.usd,
      change24h: typeof q.usd_24h_change === "number" ? q.usd_24h_change : null,
      marketCap: typeof q.usd_market_cap === "number" ? q.usd_market_cap : null,
    };
  } catch {
    return { ok: false as const };
  }
}

async function fetchHistory(coinId: string) {
  try {
    const url = `https://api.coingecko.com/api/v3/coins/${coinId}/market_chart?vs_currency=usd&days=30&interval=daily`;
    const resp = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(COINGECKO_TIMEOUT_MS),
    });
    if (!resp.ok) return { ok: false as const };
    const json = (await resp.json()) as { prices?: Array<[number, number]> };
    const points = (json.prices ?? []).map(([ts, price]) => ({
      date: new Date(ts).toISOString().slice(0, 10),
      closing_price: String(price),
    }));
    return { ok: true as const, points };
  } catch {
    return { ok: false as const };
  }
}

export const getChainPrice = createServerFn({ method: "GET" })
  .inputValidator(priceInput)
  .handler(async ({ data }) => {
    const coinId = COINGECKO_ID_BY_CHAIN[data.chainId];
    if (!coinId) return { ok: false as const };
    return priceCache.getOrLoad(
      coinId,
      () => fetchPrice(coinId),
      (v) => v.ok,
    );
  });

// 30-day price history fallback for the explorer's Price chart. Some chains'
// own Blockscout instance has no price-chart history at all (chart_data: []
// from /stats/charts/market when no oracle is configured). Wherever a CoinGecko id is known (see
// COINGECKO_ID_BY_CHAIN above), CoinGecko's own market_chart endpoint gives
// real daily closing prices to chart instead of an empty state.
export const getChainPriceHistory = createServerFn({ method: "GET" })
  .inputValidator(priceInput)
  .handler(async ({ data }) => {
    const coinId = COINGECKO_ID_BY_CHAIN[data.chainId];
    if (!coinId) return { ok: false as const };
    return historyCache.getOrLoad(
      coinId,
      () => fetchHistory(coinId),
      (v) => v.ok,
    );
  });

// Ecosystem-wide deployment stats, read from the onchain ProjectRegistry:
//   - totalContracts: the registry's totalDeployments counter (every recorded deploy)
//   - totalUsers:     distinct wallets that recorded a deployment, counted from
//     the registry's successful recordDeployment transactions (the registry
//     contract doesn't track unique deployers itself, so we derive it from the
//     explorer-indexed tx history).

const statsInput = z.object({
  chainId: qieChainId,
  registry: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
});

export const getEcosystemStats = createServerFn({ method: "GET" })
  .inputValidator(statsInput)
  .handler(async ({ data }) => {
    const { chainId, registry } = data;

    // Total contracts: the authoritative onchain counter.
    let totalContracts = 0;
    try {
      const client = clientFor(chainId);
      const total = await bounded(
        client.readContract({
          address: registry as `0x${string}`,
          abi: projectRegistryAbi,
          functionName: "totalDeployments",
        }),
      );
      totalContracts = Number(total as bigint);
    } catch {
      /* leave 0 if the registry is unreachable */
    }

    // Total users: unique senders of successful recordDeployment txs, from the
    // explorer's indexed tx list (the node's getLogs is range-limited on QIE).
    let totalUsers = 0;
    const txs = await registryTxs(chainId, registry).catch(() => null);
    if (txs) {
      totalUsers = new Set(registrations(txs, registry).map((r) => r.tx.from.toLowerCase())).size;
    }

    return { chainId, totalContracts, totalUsers };
  });

// Combined ecosystem stats across every configured chain, so the
// Overview/landing show one universal number rather than a per-chain figure:
//   - totalContracts: sum of each chain's onchain totalDeployments counter
//   - totalUsers:     unique wallets PER CHAIN FAMILY, summed. QIE testnet and
//     QIE mainnet share one dedup set (a wallet that deployed on both is one
//     QIE user).
const combinedStatsInput = z.object({
  chains: z
    .array(z.object({ chainId: qieChainId, registry: z.string().regex(/^0x[a-fA-F0-9]{40}$/) }))
    .min(1)
    .max(2),
});

export const getCombinedEcosystemStats = createServerFn({ method: "GET" })
  .inputValidator(combinedStatsInput)
  .handler(async ({ data }) => {
    let totalContracts = 0;
    const deployersByFamily = new Map<string, Set<string>>();
    // What each chain actually answered. null means it could not be read, so a
    // caller can say "partial" instead of presenting an undercount as the total.
    const perChain = new Map<
      number,
      { chainId: number; contracts: number | null; users: number | null; indexing?: boolean }
    >();
    const entry = (chainId: number) => {
      let e = perChain.get(chainId);
      if (!e) {
        e = { chainId, contracts: null, users: null };
        perChain.set(chainId, e);
      }
      return e;
    };

    await Promise.all(
      data.chains.map(async ({ chainId, registry }) => {
        // Authoritative onchain counter per chain.
        try {
          const client = clientFor(chainId);
          const total = await bounded(
            client.readContract({
              address: registry as `0x${string}`,
              abi: projectRegistryAbi,
              functionName: "totalDeployments",
            }),
          );
          totalContracts += Number(total as bigint);
          entry(chainId).contracts = Number(total as bigint);
        } catch {
          entry(chainId);
        }

        // Union the deployer addresses from this chain's recordDeployment
        // txs into its family's set (see CHAIN_FAMILY above).
        const txs = await registryTxs(chainId, registry).catch(() => null);
        if (!txs) {
          // The explorer did not answer (QIE's testnet explorer certificate
          // expired): count deployers from the registry's own events.
          const idx = await registryIndex(chainId, registry).catch(() => null);
          if (!idx) {
            entry(chainId);
            return;
          }
          const familyKey = CHAIN_FAMILY[chainId] ?? String(chainId);
          let familySet = deployersByFamily.get(familyKey);
          if (!familySet) {
            familySet = new Set<string>();
            deployersByFamily.set(familyKey, familySet);
          }
          const chainUsers = new Set(idx.rows.map((r) => r.deployer));
          for (const u of chainUsers) familySet.add(u);
          entry(chainId).users = chainUsers.size;
          entry(chainId).indexing = !idx.complete;
        } else {
          const familyKey = CHAIN_FAMILY[chainId] ?? String(chainId);
          let familySet = deployersByFamily.get(familyKey);
          if (!familySet) {
            familySet = new Set<string>();
            deployersByFamily.set(familyKey, familySet);
          }
          const chainUsers = new Set<string>();
          for (const { tx } of registrations(txs, registry)) {
            familySet.add(tx.from.toLowerCase());
            chainUsers.add(tx.from.toLowerCase());
          }
          entry(chainId).users = chainUsers.size;
        }
      }),
    );

    const totalUsers = [...deployersByFamily.values()].reduce((sum, set) => sum + set.size, 0);
    const chains = data.chains.map((c) => entry(c.chainId));
    return {
      totalContracts,
      totalUsers,
      chains,
      /** True when every chain answered both reads. */
      complete: chains.every((c) => c.contracts !== null && c.users !== null),
    };
  });

// Per-template deploy counts, derived from the registry's successful
// recordDeployment transactions (the templateId is the 2nd calldata arg).
const templateStatsInput = z.object({
  chainId: qieChainId,
  registry: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
});

export const getTemplateDeployCounts = createServerFn({ method: "GET" })
  .inputValidator(templateStatsInput)
  .handler(async ({ data }) => {
    const { chainId, registry } = data;
    const counts: Record<string, number> = {};
    const txs = await registryTxs(chainId, registry).catch(() => null);
    // A contract registered twice is one deploy of its template.
    const seen = new Set<string>();
    for (const { args } of registrations(txs ?? [], registry)) {
      const key = args.contractAddress.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      counts[args.templateId] = (counts[args.templateId] ?? 0) + 1;
    }
    return { chainId, counts };
  });

// Every contract deployed through DevStation on this chain, decoded from the
// registry's successful recordDeployment transactions. Newest first.
export interface EcosystemDeployment {
  contractAddress: string;
  templateId: string;
  projectName: string;
  deployer: string;
  txHash: string;
  timestamp: number; // epoch seconds
  chainId?: number; // set by the combined query so a row knows its network
}

/** Registry entries as rows, newest first, one per contract (its first
 *  registration). */
function deploymentRows(txs: ExplorerTx[], registry: string, chainId?: number) {
  const rows: EcosystemDeployment[] = [];
  const seen = new Set<string>();
  const oldestFirst = registrations(txs, registry).sort(
    (a, b) => Number(a.tx.timeStamp ?? 0) - Number(b.tx.timeStamp ?? 0),
  );
  for (const { tx, args } of oldestFirst) {
    const key = args.contractAddress.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({
      contractAddress: args.contractAddress,
      templateId: args.templateId,
      projectName: args.projectName,
      deployer: tx.from,
      txHash: tx.hash ?? "",
      timestamp: Number(tx.timeStamp ?? 0),
      ...(chainId !== undefined ? { chainId } : {}),
    });
  }
  return rows.reverse();
}

/** Event-index rows in the same shape, one per contract (first record). */
function indexedRows(rows: IndexedDeployment[], chainId: number): EcosystemDeployment[] {
  const seen = new Set<string>();
  const out: EcosystemDeployment[] = [];
  for (const r of [...rows].sort((a, b) => a.block - b.block)) {
    if (seen.has(r.contractAddress)) continue;
    seen.add(r.contractAddress);
    out.push({
      contractAddress: r.contractAddress,
      templateId: r.templateId,
      projectName: r.projectName,
      deployer: r.deployer,
      txHash: r.txHash,
      timestamp: r.timestamp,
      chainId,
    });
  }
  return out.reverse();
}

export const getAllDeployments = createServerFn({ method: "GET" })
  .inputValidator(templateStatsInput)
  .handler(async ({ data }) => {
    const { chainId, registry } = data;
    const txs = await registryTxs(chainId, registry).catch(() => null);
    return { chainId, deployments: deploymentRows(txs ?? [], registry) };
  });

// Every contract deployed through DevStation across BOTH networks, tagged with
// the chainId of the chain it came from, merged newest-first. Powers the unified
// Activity page so it reflects total ecosystem activity, not one chain at a time.
export const getAllDeploymentsCombined = createServerFn({ method: "GET" })
  .inputValidator(combinedStatsInput)
  .handler(async ({ data }) => {
    const perChain = await Promise.all(
      data.chains.map(async ({ chainId, registry }) => {
        const txs = await registryTxs(chainId, registry).catch(() => null);
        if (txs) return deploymentRows(txs, registry, chainId);
        const idx = await registryIndex(chainId, registry).catch(() => null);
        return indexedRows(idx?.rows ?? [], chainId);
      }),
    );
    const all = perChain.flat();
    all.sort((a, b) => b.timestamp - a.timestamp);
    return { deployments: all };
  });

// Every contract label, decoded from the registry's submitLabel transaction
// history. QIE's EVM lacks the MCOPY opcode (0x5e) that solc 0.8.26 emits for
// string-returning view functions, so getLabel/batchGetLabels REVERT on-chain.
// Reading from tx calldata sidesteps that entirely. Newest write per address
// wins (a re-label overwrites). Returns plain serializable fields.
const SUBMIT_LABEL_SELECTOR = "0x194cab0d"; // submitLabel(address,string,string,string,bool)

export interface EcosystemLabel {
  address: string;
  name: string;
  category: string;
  submitter: string;
  autoLabeled: boolean;
  timestamp: number; // epoch seconds
}

// The deployed ContractLabelRegistry.submitLabel takes `autoLabeled` as a
// caller-supplied bool with NO on-chain access control tying it to a real
// DevStation deploy: anyone can call it directly (bypassing the app UI
// entirely) with autoLabeled=true and get an instantly-"AUTO"/trusted label
// for any address. Since the already-deployed contract's bytecode can't be
// patched, this cross-checks every autoLabeled=true claim against
// ProjectRegistry's own recordDeployment history: it's only trusted as
// "AUTO" if that exact (submitter, contractAddress) pair actually deployed
// through DevStation. Anything that doesn't match is downgraded to
// COMMUNITY (unverified, pending) client-side, regardless of what the raw
// on-chain flag says. Fails closed: if the registry lookup itself fails,
// every autoLabeled claim on this response is downgraded rather than trusted.
async function verifiedAutoDeployPairs(chainId: number): Promise<Set<string> | null> {
  const registry = projectRegistryAddress(chainId);
  if (!isContractConfigured(registry)) return new Set();
  const txs = await registryTxs(chainId, registry).catch(() => null);
  if (!txs) return null; // couldn't verify: caller fails closed
  return new Set(
    registrations(txs, registry).map(
      ({ tx, args }) => `${tx.from.toLowerCase()}:${args.contractAddress.toLowerCase()}`,
    ),
  );
}

export const getAllLabels = createServerFn({ method: "GET" })
  .inputValidator(templateStatsInput)
  .handler(async ({ data }) => {
    const { chainId, registry } = data;
    try {
      const listed = await registryTxs(chainId, registry, "label");
      if (!listed) throw new Error("The explorer did not answer.");
      // Oldest first → later writes overwrite earlier ones for the same address.
      const txs = [...listed].sort((a, b) => Number(a.timeStamp ?? 0) - Number(b.timeStamp ?? 0));
      const byAddr = new Map<string, EcosystemLabel>();
      /** Later submissions by someone other than the first submitter. Kept
       *  only to let the contract's deployer take its own label back. */
      const overrides = new Map<string, EcosystemLabel[]>();
      for (const t of txs) {
        if (t.to?.toLowerCase() !== registry.toLowerCase()) continue;
        if (!(t.input ?? "").startsWith(SUBMIT_LABEL_SELECTOR)) continue;
        if (t.isError !== "0") continue;
        try {
          const decoded = decodeFunctionData({
            abi: contractLabelRegistryAbi,
            data: t.input as `0x${string}`,
          });
          if (decoded.functionName !== "submitLabel") continue;
          const addr = (decoded.args[0] as string).toLowerCase();
          // First submitter owns the label; only they (or, below, the
          // contract's deployer) may change it. Last-write-wins let anyone
          // rename any contract.
          const existing = byAddr.get(addr);
          if (existing && existing.submitter.toLowerCase() !== t.from.toLowerCase()) {
            (overrides.get(addr) ?? overrides.set(addr, []).get(addr)!).push({
              address: decoded.args[0] as string,
              name: decoded.args[1] as string,
              category: decoded.args[2] as string,
              autoLabeled: decoded.args[4] as boolean,
              submitter: t.from,
              timestamp: Number(t.timeStamp ?? 0),
            });
            continue;
          }
          byAddr.set(addr, {
            address: decoded.args[0] as string,
            name: decoded.args[1] as string,
            category: decoded.args[2] as string,
            autoLabeled: decoded.args[4] as boolean,
            submitter: t.from,
            timestamp: Number(t.timeStamp ?? 0),
          });
        } catch {
          /* skip un-decodable */
        }
      }

      const verifiedPairs = await verifiedAutoDeployPairs(chainId);
      const needCreator = [...byAddr.values()]
        .filter((l) => l.autoLabeled || overrides.has(l.address.toLowerCase()))
        .map((l) => l.address);
      const creators =
        needCreator.length > 0 ? await contractCreators(chainId, needCreator) : new Map();
      // The deployer's own latest label replaces a stranger's.
      for (const [addr, list] of overrides) {
        const creator = creators?.get(addr);
        const own = creator
          ? [...list].reverse().find((l) => l.submitter.toLowerCase() === creator)
          : undefined;
        if (own) byAddr.set(addr, own);
      }
      const labels = [...byAddr.values()].map((l) => {
        if (!l.autoLabeled) return l;
        const pairKey = `${l.submitter.toLowerCase()}:${l.address.toLowerCase()}`;
        const recorded = verifiedPairs !== null && verifiedPairs.has(pairKey);
        // The deployer of record, not just a registry entry anyone can write.
        const deployedBySubmitter =
          creators !== null && creators.get(l.address.toLowerCase()) === l.submitter.toLowerCase();
        return recorded && deployedBySubmitter ? l : { ...l, autoLabeled: false };
      });
      return { chainId, labels: labels.reverse() }; // newest first
    } catch {
      return { chainId, labels: [] as EcosystemLabel[] };
    }
  });
