// Every contract deployed through DevStation, from each network's
// ProjectRegistry: decoded from the explorer's transaction list where it
// answers, rebuilt from the registry's own events where it does not. One row
// per contract (its first registration), newest first, tagged with its network.

import { SUPPORTED_CHAINS } from "@/lib/chains";
import { isContractConfigured, projectRegistryAddress } from "@/lib/contracts";
import { explorerTxList } from "@/lib/api/explorer-txlist.server";
import { registryIndex, type IndexedDeployment } from "@/lib/api/registry-index.server";
import { registrations, type ExplorerTx } from "@/lib/api/registry-history";
import { TtlCache } from "@/lib/api/ttl-cache";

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
export function deploymentRows(txs: ExplorerTx[], registry: string, chainId?: number) {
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
export function indexedRows(rows: IndexedDeployment[], chainId: number): EcosystemDeployment[] {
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

/** Why a network's rows may be incomplete. */
export type FeedGap =
  /** The explorer returns at most 5,000 transactions: older deploys are missing. */
  | "capped"
  /** Read from the registry's events, whose scan has not reached the start yet. */
  | "indexing"
  /** Neither the explorer nor the registry's events could be read. */
  | "unreadable";

export interface DeploymentFeed {
  deployments: Array<EcosystemDeployment & { chainId: number }>;
  gaps: Array<{ chainId: number; gap: FeedGap }>;
}

/** One network's rows and whether they are complete. */
export async function chainDeployments(
  chainId: number,
  registry: string,
): Promise<{ rows: Array<EcosystemDeployment & { chainId: number }>; gap?: FeedGap }> {
  const list = await explorerTxList(chainId, registry).catch(() => null);
  if (list) {
    const rows = deploymentRows(list.txs, registry, chainId) as Array<
      EcosystemDeployment & { chainId: number }
    >;
    return list.partial ? { rows, gap: "capped" } : { rows };
  }
  const idx = await registryIndex(chainId, registry).catch(() => null);
  if (!idx) return { rows: [], gap: "unreadable" };
  const rows = indexedRows(idx.rows, chainId) as Array<EcosystemDeployment & { chainId: number }>;
  return idx.complete ? { rows } : { rows, gap: "indexing" };
}

const feedCache = new TtlCache<DeploymentFeed>(60_000, 4);

/** Every network's rows, merged newest first. Cached for a minute. */
export function deploymentFeed(): Promise<DeploymentFeed> {
  return feedCache.getOrLoad("all", async () => {
    const chains = SUPPORTED_CHAINS.map((c) => ({
      chainId: c.id,
      registry: projectRegistryAddress(c.id),
    })).filter((c) => isContractConfigured(c.registry));
    const perChain = await Promise.all(
      chains.map(async (c) => ({
        chainId: c.chainId,
        ...(await chainDeployments(c.chainId, c.registry)),
      })),
    );
    const deployments = perChain.flatMap((c) => c.rows);
    deployments.sort((a, b) => b.timestamp - a.timestamp);
    return {
      deployments,
      gaps: perChain.flatMap((c) => (c.gap ? [{ chainId: c.chainId, gap: c.gap }] : [])),
    };
  });
}
