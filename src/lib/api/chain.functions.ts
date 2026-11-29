import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createPublicClient, fallback, http, formatUnits, decodeFunctionData } from "viem";
import {
  qieTestnet,
  qieMainnet,
  botTestnet,
  botMainnet,
  SUPPORTED_CHAINS,
  chainConfig,
} from "@/lib/chains";
import { projectRegistryAbi } from "@/lib/abis/projectRegistry";
import { contractLabelRegistryAbi } from "@/lib/abis/contractLabelRegistry";
import { projectRegistryAddress, isContractConfigured } from "@/lib/contracts";
import { fetchExplorer } from "@/lib/api/explorer-fetch";
import { contractCreators } from "@/lib/labels/creators";

function clientFor(chainId: number) {
  const chain = SUPPORTED_CHAINS.find((c) => c.id === chainId) ?? qieTestnet;
  // Every RPC the chain lists, in order. QIE Testnet's rpc1 has been down for
  // days while the chain kept running; with only the first URL, its whole
  // deployment count silently dropped out of the ecosystem totals.
  return createPublicClient({
    chain,
    transport: fallback(chain.rpcUrls.default.http.map((url) => http(url))),
  });
}

// Groups a chain id by FAMILY (testnet + mainnet of the same chain share a
// key): used so "unique wallets" is deduped within a family (a wallet that
// deployed on both QIE testnet and QIE mainnet is one QIE user) without
// merging unrelated ecosystems together (a wallet on QIE and a wallet on BOT
// Chain are two separate users, not one). Falls back to the chain id itself
// for anything not explicitly mapped, so an unmapped chain just never dedupes
// with another instead of erroring.
const CHAIN_FAMILY: Record<number, string> = {
  [qieTestnet.id]: "qie",
  [qieMainnet.id]: "qie",
  [botTestnet.id]: "bot",
  [botMainnet.id]: "bot",
};

const chainInput = z.object({ chainId: z.number().optional() });

// Live network status: block height + gas price from the QIE RPC.
export const getNetworkStatus = createServerFn({ method: "GET" })
  .inputValidator(chainInput)
  .handler(async ({ data }) => {
    const chainId = data.chainId ?? qieTestnet.id;
    try {
      const client = clientFor(chainId);
      const [blockNumber, gasPrice] = await Promise.all([
        client.getBlockNumber(),
        client.getGasPrice(),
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
// CoinGecko listing (e.g. BOT Chain, as of this writing) return ok:false and
// the UI falls back to Blockscout's own coin_price field, which BOT Chain's
// explorer already populates natively.
const COINGECKO_ID_BY_CHAIN: Record<number, string> = {
  [qieTestnet.id]: "qie",
  [qieMainnet.id]: "qie",
};

const priceInput = z.object({ chainId: z.number() });

export const getChainPrice = createServerFn({ method: "GET" })
  .inputValidator(priceInput)
  .handler(async ({ data }) => {
    const coinId = COINGECKO_ID_BY_CHAIN[data.chainId];
    if (!coinId) return { ok: false as const };
    try {
      const url = `https://api.coingecko.com/api/v3/simple/price?ids=${coinId}&vs_currencies=usd&include_24hr_change=true&include_market_cap=true`;
      const resp = await fetch(url, { headers: { accept: "application/json" } });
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
  });

// 30-day price history fallback for the explorer's Price chart. Some chains'
// own Blockscout instance has no price-chart history at all (BOT Chain
// confirmed live to return chart_data: [] from /stats/charts/market: no
// oracle configured). Wherever a CoinGecko id is known (see
// COINGECKO_ID_BY_CHAIN above), CoinGecko's own market_chart endpoint gives
// real daily closing prices to chart instead of an empty state.
export const getChainPriceHistory = createServerFn({ method: "GET" })
  .inputValidator(priceInput)
  .handler(async ({ data }) => {
    const coinId = COINGECKO_ID_BY_CHAIN[data.chainId];
    if (!coinId) return { ok: false as const };
    try {
      const url = `https://api.coingecko.com/api/v3/coins/${coinId}/market_chart?vs_currency=usd&days=30&interval=daily`;
      const resp = await fetch(url, { headers: { accept: "application/json" } });
      if (!resp.ok) return { ok: false as const };
      const json = (await resp.json()) as { prices?: Array<[number, number]> };
      const prices = json.prices ?? [];
      const points = prices.map(([ts, price]) => ({
        date: new Date(ts).toISOString().slice(0, 10),
        closing_price: String(price),
      }));
      return { ok: true as const, points };
    } catch {
      return { ok: false as const };
    }
  });

// Ecosystem-wide deployment stats, read from the onchain ProjectRegistry:
//   - totalContracts: the registry's totalDeployments counter (every recorded deploy)
//   - totalUsers:     distinct wallets that recorded a deployment, counted from
//     the registry's successful recordDeployment transactions (the registry
//     contract doesn't track unique deployers itself, so we derive it from the
//     explorer-indexed tx history).
const RECORD_DEPLOYMENT_SELECTOR = "0x4311b312"; // recordDeployment(address,string,string,string,string)

const statsInput = z.object({
  chainId: z.number(),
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
      const total = await client.readContract({
        address: registry as `0x${string}`,
        abi: projectRegistryAbi,
        functionName: "totalDeployments",
      });
      totalContracts = Number(total as bigint);
    } catch {
      /* leave 0 if the registry is unreachable */
    }

    // Total users: unique senders of successful recordDeployment txs, from the
    // explorer's indexed tx list (the node's getLogs is range-limited on QIE).
    let totalUsers = 0;
    try {
      const api = chainConfig(chainId).explorerApiUrl;
      const url = `${api}?module=account&action=txlist&address=${registry}&sort=asc`;
      const resp = await fetchExplorer(url);
      const json = (await resp.json()) as {
        result?: Array<{ to?: string; from: string; input?: string; isError?: string }>;
      };
      const txs = Array.isArray(json.result) ? json.result : [];
      const deployers = new Set(
        txs
          .filter(
            (t) =>
              t.to?.toLowerCase() === registry.toLowerCase() &&
              (t.input ?? "").startsWith(RECORD_DEPLOYMENT_SELECTOR) &&
              t.isError === "0",
          )
          .map((t) => t.from.toLowerCase()),
      );
      totalUsers = deployers.size;
    } catch {
      /* leave 0 if the explorer is unreachable */
    }

    return { chainId, totalContracts, totalUsers };
  });

// Combined ecosystem stats across every configured chain, so the
// Overview/landing show one universal number rather than a per-chain figure:
//   - totalContracts: sum of each chain's onchain totalDeployments counter
//   - totalUsers:     unique wallets PER CHAIN FAMILY, summed. QIE testnet and
//     QIE mainnet share one dedup set (a wallet that deployed on both is one
//     QIE user), but that set is never merged with another family's: a
//     wallet on QIE and a wallet on BOT Chain are two separate users, not
//     one, even though today only QIE actually has a registry deployed.
const combinedStatsInput = z.object({
  chains: z
    .array(z.object({ chainId: z.number(), registry: z.string().regex(/^0x[a-fA-F0-9]{40}$/) }))
    .min(1),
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
      { chainId: number; contracts: number | null; users: number | null }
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
          const total = await client.readContract({
            address: registry as `0x${string}`,
            abi: projectRegistryAbi,
            functionName: "totalDeployments",
          });
          totalContracts += Number(total as bigint);
          entry(chainId).contracts = Number(total as bigint);
        } catch {
          entry(chainId);
        }

        // Union the deployer addresses from this chain's recordDeployment
        // txs into its family's set (see CHAIN_FAMILY above).
        try {
          const api = chainConfig(chainId).explorerApiUrl;
          const url = `${api}?module=account&action=txlist&address=${registry}&sort=asc`;
          const resp = await fetchExplorer(url);
          const json = (await resp.json()) as {
            result?: Array<{ to?: string; from: string; input?: string; isError?: string }>;
          };
          const txs = Array.isArray(json.result) ? json.result : [];
          const familyKey = CHAIN_FAMILY[chainId] ?? String(chainId);
          let familySet = deployersByFamily.get(familyKey);
          if (!familySet) {
            familySet = new Set<string>();
            deployersByFamily.set(familyKey, familySet);
          }
          const chainUsers = new Set<string>();
          for (const t of txs) {
            if (
              t.to?.toLowerCase() === registry.toLowerCase() &&
              (t.input ?? "").startsWith(RECORD_DEPLOYMENT_SELECTOR) &&
              t.isError === "0"
            ) {
              familySet.add(t.from.toLowerCase());
              chainUsers.add(t.from.toLowerCase());
            }
          }
          if (Array.isArray(json.result)) entry(chainId).users = chainUsers.size;
        } catch {
          entry(chainId);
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
  chainId: z.number(),
  registry: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
});

export const getTemplateDeployCounts = createServerFn({ method: "GET" })
  .inputValidator(templateStatsInput)
  .handler(async ({ data }) => {
    const { chainId, registry } = data;
    const counts: Record<string, number> = {};
    try {
      const api = chainConfig(chainId).explorerApiUrl;
      const url = `${api}?module=account&action=txlist&address=${registry}&sort=asc`;
      const resp = await fetchExplorer(url);
      const json = (await resp.json()) as {
        result?: Array<{ to?: string; input?: string; isError?: string }>;
      };
      const txs = Array.isArray(json.result) ? json.result : [];
      for (const t of txs) {
        if (t.to?.toLowerCase() !== registry.toLowerCase()) continue;
        if (!(t.input ?? "").startsWith(RECORD_DEPLOYMENT_SELECTOR)) continue;
        if (t.isError !== "0") continue;
        try {
          const decoded = decodeFunctionData({
            abi: projectRegistryAbi,
            data: t.input as `0x${string}`,
          });
          if (decoded.functionName === "recordDeployment") {
            const templateId = decoded.args[1] as string;
            counts[templateId] = (counts[templateId] ?? 0) + 1;
          }
        } catch {
          /* skip un-decodable tx */
        }
      }
    } catch {
      /* leave counts empty if the explorer is unreachable */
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

export const getAllDeployments = createServerFn({ method: "GET" })
  .inputValidator(templateStatsInput)
  .handler(async ({ data }) => {
    const { chainId, registry } = data;
    const deployments: EcosystemDeployment[] = [];
    try {
      const api = chainConfig(chainId).explorerApiUrl;
      const url = `${api}?module=account&action=txlist&address=${registry}&sort=desc`;
      const resp = await fetchExplorer(url);
      const json = (await resp.json()) as {
        result?: Array<{
          to?: string;
          from: string;
          hash: string;
          input?: string;
          isError?: string;
          timeStamp?: string;
        }>;
      };
      const txs = Array.isArray(json.result) ? json.result : [];
      for (const t of txs) {
        if (t.to?.toLowerCase() !== registry.toLowerCase()) continue;
        if (!(t.input ?? "").startsWith(RECORD_DEPLOYMENT_SELECTOR)) continue;
        if (t.isError !== "0") continue;
        try {
          const decoded = decodeFunctionData({
            abi: projectRegistryAbi,
            data: t.input as `0x${string}`,
          });
          if (decoded.functionName !== "recordDeployment") continue;
          deployments.push({
            contractAddress: decoded.args[0] as string,
            templateId: decoded.args[1] as string,
            projectName: decoded.args[2] as string,
            deployer: t.from,
            txHash: t.hash,
            timestamp: Number(t.timeStamp ?? 0),
          });
        } catch {
          /* skip un-decodable */
        }
      }
    } catch {
      /* leave empty if the explorer is unreachable */
    }
    return { chainId, deployments };
  });

// Every contract deployed through DevStation across BOTH networks, tagged with
// the chainId of the chain it came from, merged newest-first. Powers the unified
// Activity page so it reflects total ecosystem activity, not one chain at a time.
export const getAllDeploymentsCombined = createServerFn({ method: "GET" })
  .inputValidator(combinedStatsInput)
  .handler(async ({ data }) => {
    const all: EcosystemDeployment[] = [];
    await Promise.all(
      data.chains.map(async ({ chainId, registry }) => {
        try {
          const api = chainConfig(chainId).explorerApiUrl;
          const url = `${api}?module=account&action=txlist&address=${registry}&sort=desc`;
          const resp = await fetchExplorer(url);
          const json = (await resp.json()) as {
            result?: Array<{
              to?: string;
              from: string;
              hash: string;
              input?: string;
              isError?: string;
              timeStamp?: string;
            }>;
          };
          const txs = Array.isArray(json.result) ? json.result : [];
          for (const t of txs) {
            if (t.to?.toLowerCase() !== registry.toLowerCase()) continue;
            if (!(t.input ?? "").startsWith(RECORD_DEPLOYMENT_SELECTOR)) continue;
            if (t.isError !== "0") continue;
            try {
              const decoded = decodeFunctionData({
                abi: projectRegistryAbi,
                data: t.input as `0x${string}`,
              });
              if (decoded.functionName !== "recordDeployment") continue;
              all.push({
                contractAddress: decoded.args[0] as string,
                templateId: decoded.args[1] as string,
                projectName: decoded.args[2] as string,
                deployer: t.from,
                txHash: t.hash,
                timestamp: Number(t.timeStamp ?? 0),
                chainId,
              });
            } catch {
              /* skip un-decodable */
            }
          }
        } catch {
          /* skip this chain if the explorer is unreachable */
        }
      }),
    );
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
  try {
    const api = chainConfig(chainId).explorerApiUrl;
    const url = `${api}?module=account&action=txlist&address=${registry}&sort=asc`;
    const resp = await fetchExplorer(url);
    const json = (await resp.json()) as {
      result?: Array<{ to?: string; from: string; input?: string; isError?: string }>;
    };
    const txs = Array.isArray(json.result) ? json.result : [];
    const pairs = new Set<string>();
    for (const t of txs) {
      if (t.to?.toLowerCase() !== registry.toLowerCase()) continue;
      if (!(t.input ?? "").startsWith(RECORD_DEPLOYMENT_SELECTOR)) continue;
      if (t.isError !== "0") continue;
      try {
        const decoded = decodeFunctionData({
          abi: projectRegistryAbi,
          data: t.input as `0x${string}`,
        });
        if (decoded.functionName !== "recordDeployment") continue;
        const contractAddress = (decoded.args[0] as string).toLowerCase();
        pairs.add(`${t.from.toLowerCase()}:${contractAddress}`);
      } catch {
        /* skip un-decodable */
      }
    }
    return pairs;
  } catch {
    return null; // couldn't verify: caller fails closed
  }
}

export const getAllLabels = createServerFn({ method: "GET" })
  .inputValidator(templateStatsInput)
  .handler(async ({ data }) => {
    const { chainId, registry } = data;
    try {
      const api = chainConfig(chainId).explorerApiUrl;
      const url = `${api}?module=account&action=txlist&address=${registry}&sort=asc`;
      const resp = await fetchExplorer(url);
      const json = (await resp.json()) as {
        result?: Array<{
          to?: string;
          from: string;
          input?: string;
          isError?: string;
          timeStamp?: string;
        }>;
      };
      const txs = Array.isArray(json.result) ? json.result : [];
      // asc order → later writes overwrite earlier ones for the same address.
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
