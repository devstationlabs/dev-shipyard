// The ContractLabelRegistry's labels, read the best way each chain allows.
// Shared by getAllLabels (Label Registry page, AddressChip, review screen) and
// the Routebook decoder, so both see the same names with the same trust.
//
// Mainnet's registry (v2) answers getLabeledContractsPage and getLabel, so it
// is read directly: names, the real `approved` flag, descriptions and
// submitters are exactly what the chain says. Testnet's (v1) string views
// revert (its bytecode uses MCOPY, which QIE lacks), so there the labels are
// rebuilt from the registry's successful transactions (registry-state.ts).
// Both reads are bounded (1,000 labels from the chain; 5,000 transactions
// from the explorer) and say when that bound cut the list short.

import { createPublicClient, type PublicClient } from "viem";
import { SUPPORTED_CHAINS, rpcTransport } from "@/lib/chains";
import { contractLabelRegistryAbi } from "@/lib/abis/contractLabelRegistry";
import { isContractConfigured, labelRegistryAddress } from "@/lib/contracts";
import { explorerTxList } from "@/lib/api/explorer-txlist.server";
import { TtlCache } from "@/lib/api/ttl-cache";
import { withDeadline } from "@/lib/deadline";
import { chainCapabilities } from "@/lib/onchain/capabilities";
import { replayLabelTxs, type RegistryLabel } from "./registry-state";

export interface RegistryLabels {
  labels: RegistryLabel[];
  /** A bound (or a failed read) left some labels out. */
  partial: boolean;
  source: "chain" | "explorer";
}

/** Most labels read from the chain per load (each one is a getLabel). */
const MAX_CHAIN_LABELS = 1000;
const LABEL_PAGE = 200;
const READ_MS = 10_000;

const clients = new Map<number, PublicClient>();
function clientFor(chainId: number): PublicClient | null {
  const chain = SUPPORTED_CHAINS.find((c) => c.id === chainId);
  if (!chain) return null;
  let c = clients.get(chainId);
  if (!c) {
    c = createPublicClient({ chain, transport: rpcTransport(chain) }) as PublicClient;
    clients.set(chainId, c);
  }
  return c;
}

const TIMED_OUT = Symbol("timed-out");
async function bounded<T>(work: Promise<T>): Promise<T> {
  const v = await withDeadline(work, READ_MS, TIMED_OUT);
  if (v === TIMED_OUT) throw new Error("timed out");
  return v as T;
}

async function fromChain(client: PublicClient, registry: `0x${string}`): Promise<RegistryLabels> {
  const read = <T>(functionName: string, args: readonly unknown[] = []) =>
    bounded(
      client.readContract({
        address: registry,
        abi: contractLabelRegistryAbi,
        functionName: functionName as never,
        args: args as never,
      }) as Promise<T>,
    );
  const total = Number(await read<bigint>("totalLabels"));
  const want = Math.min(total, MAX_CHAIN_LABELS);
  const addresses: `0x${string}`[] = [];
  for (let offset = 0; offset < want; offset += LABEL_PAGE) {
    const page = await read<readonly `0x${string}`[]>("getLabeledContractsPage", [
      BigInt(offset),
      BigInt(Math.min(LABEL_PAGE, want - offset)),
    ]);
    if (page.length === 0) break;
    addresses.push(...page);
  }
  type Raw = {
    name: string;
    category: string;
    description: string;
    submitter: string;
    submittedAt: bigint;
    approved: boolean;
    autoLabeled: boolean;
  };
  const labels: RegistryLabel[] = [];
  // A few at a time: QIE's public RPCs rate-limit bursts.
  for (let i = 0; i < addresses.length; i += 8) {
    const batch = addresses.slice(i, i + 8);
    const rows = await Promise.all(batch.map((a) => read<Raw>("getLabel", [a])));
    rows.forEach((r, j) => {
      if (!r.name) return;
      labels.push({
        address: batch[j],
        name: r.name,
        category: r.category,
        description: r.description,
        submitter: r.submitter,
        timestamp: Number(r.submittedAt),
        autoLabeled: r.autoLabeled,
        approved: r.approved,
      });
    });
  }
  labels.sort((a, b) => b.timestamp - a.timestamp);
  return { labels, partial: total > want, source: "chain" };
}

/** The registry's owner: the wallet trusted to pre-approve labels on a
 *  registry that does not enforce it (v1). */
async function owner(client: PublicClient, registry: `0x${string}`): Promise<Set<string>> {
  try {
    const o = await bounded(
      client.readContract({
        address: registry,
        abi: contractLabelRegistryAbi,
        functionName: "owner",
      }),
    );
    return new Set([String(o).toLowerCase()]);
  } catch {
    return new Set();
  }
}

const cache = new TtlCache<RegistryLabels>(30_000, 8);

/**
 * Every label on this chain's registry, newest first. Throws when neither the
 * chain nor the explorer answered. Cached for 30 seconds per chain.
 */
export function loadRegistryLabels(chainId: number): Promise<RegistryLabels> {
  const registry = labelRegistryAddress(chainId);
  const client = clientFor(chainId);
  if (!isContractConfigured(registry) || !client) {
    return Promise.resolve({ labels: [], partial: false, source: "chain" });
  }
  const caps = chainCapabilities(chainId).labelRegistry;
  return cache.getOrLoad(`${chainId}:${registry.toLowerCase()}`, async () => {
    if (caps.hasLabelPage && caps.readsLabelStrings) {
      try {
        return await fromChain(client, registry);
      } catch {
        /* fall back to the explorer */
      }
    }
    const list = await explorerTxList(chainId, registry);
    if (!list) throw new Error("The explorer did not answer.");
    const labels = replayLabelTxs(list.txs, registry, {
      enforcesAutoLabeler: caps.hasAutoLabeler,
      trusted: caps.hasAutoLabeler ? new Set<string>() : await owner(client, registry),
    });
    return { labels, partial: list.partial, source: "explorer" };
  });
}
