// ProjectRegistry's deployments read from the chain itself, for when QIE's
// explorer cannot be read (its testnet certificate expired in December 2026,
// and every explorer-based count went to zero with it).
//
// The registry emits DeploymentRecorded(deployer, contractAddress, templateId,
// projectName, timestamp) for every record. QIE's RPC answers eth_getLogs for
// at most 10,000 blocks at a time and the testnet registry has been live for
// millions of blocks, so the index is built a slice at a time and kept in the
// records store: each read first takes the newest blocks (so the feed is
// current at once), then spends what is left of its time budget going further
// back, and saves where it got to. After a few page loads it covers the whole
// history; from then on each read only scans the blocks since the last one.

import { createPublicClient, parseAbiItem, type PublicClient } from "viem";
import { chainConfig, rpcTransport, SUPPORTED_CHAINS } from "@/lib/chains";
import { docStore, type DocStore } from "@/lib/records/doc-store.server";

export interface IndexedDeployment {
  deployer: string;
  contractAddress: string;
  templateId: string;
  projectName: string;
  /** Seconds, from the event. */
  timestamp: number;
  txHash: string;
  block: number;
}

interface IndexDoc {
  /** First block with the registry's code. */
  deployBlock: number;
  /** Scanned range, inclusive: [bottom, top]. */
  bottom: number;
  top: number;
  rows: IndexedDeployment[];
}

export interface RegistryIndex {
  rows: IndexedDeployment[];
  /** The whole history since the registry was deployed has been scanned. */
  complete: boolean;
}

const EVENT = parseAbiItem(
  "event DeploymentRecorded(address indexed deployer, address indexed contractAddress, string templateId, string projectName, uint256 timestamp)",
);
const SPAN = 10_000; // QIE's eth_getLogs limit
const PARALLEL = 10;
const BUDGET_MS = 7_000;
const MAX_ROWS = 20_000;

const memory = new Map<string, IndexDoc>();
const inFlight = new Map<string, Promise<RegistryIndex>>();

function client(chainId: number): PublicClient {
  const chain = SUPPORTED_CHAINS.find((c) => c.id === chainId) ?? chainConfig(chainId);
  return createPublicClient({
    chain: chain as never,
    transport: rpcTransport(chain as never),
  }) as unknown as PublicClient;
}

async function findDeployBlock(c: PublicClient, address: `0x${string}`, head: number) {
  let lo = 0;
  let hi = head;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const code = await c.getCode({ address, blockNumber: BigInt(mid) }).catch(() => undefined);
    if (code && code !== "0x") hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

async function scanRange(
  c: PublicClient,
  address: `0x${string}`,
  from: number,
  to: number,
): Promise<IndexedDeployment[]> {
  const logs = await c.getLogs({
    address,
    event: EVENT,
    fromBlock: BigInt(from),
    toBlock: BigInt(to),
  });
  return logs.map((l) => ({
    deployer: (l.args.deployer ?? "").toLowerCase(),
    contractAddress: (l.args.contractAddress ?? "").toLowerCase(),
    templateId: l.args.templateId ?? "",
    projectName: l.args.projectName ?? "",
    timestamp: Number(l.args.timestamp ?? 0n),
    txHash: l.transactionHash ?? "",
    block: Number(l.blockNumber ?? 0n),
  }));
}

/** Scan [from, to] in SPAN slices, newest first, PARALLEL at a time, until
 *  the deadline. Returns what was read and the lowest block fully covered. */
async function scanDown(
  c: PublicClient,
  address: `0x${string}`,
  from: number,
  to: number,
  deadline: number,
): Promise<{ rows: IndexedDeployment[]; lowest: number }> {
  const rows: IndexedDeployment[] = [];
  let lowest = to + 1;
  while (lowest > from && Date.now() < deadline) {
    const slices: Array<[number, number]> = [];
    for (let i = 0; i < PARALLEL && lowest - i * SPAN > from; i++) {
      const hi = lowest - 1 - i * SPAN;
      slices.push([Math.max(from, hi - SPAN + 1), hi]);
    }
    const results = await Promise.all(
      slices.map(([a, b]) => scanRange(c, address, a, b).catch(() => null)),
    );
    // Advance only over the contiguous run of slices that answered.
    let ok = 0;
    for (const r of results) {
      if (!r) break;
      rows.push(...r);
      ok++;
    }
    if (ok === 0) break;
    lowest = slices[ok - 1][0];
  }
  return { rows, lowest };
}

function merge(a: IndexedDeployment[], b: IndexedDeployment[]): IndexedDeployment[] {
  const byTx = new Map<string, IndexedDeployment>();
  for (const r of [...a, ...b]) byTx.set(`${r.txHash}:${r.contractAddress}`, r);
  return [...byTx.values()].sort((x, y) => y.block - x.block).slice(0, MAX_ROWS);
}

async function load(store: DocStore | null, key: string): Promise<IndexDoc | null> {
  return store ? store.get<IndexDoc>(key) : (memory.get(key) ?? null);
}

async function save(store: DocStore | null, key: string, next: IndexDoc): Promise<IndexDoc> {
  if (!store) {
    memory.set(key, next);
    return next;
  }
  return store.update<IndexDoc>(key, (cur) =>
    cur
      ? {
          deployBlock: cur.deployBlock,
          bottom: Math.min(cur.bottom, next.bottom),
          top: Math.max(cur.top, next.top),
          rows: merge(cur.rows, next.rows),
        }
      : next,
  );
}

/** The registry's deployments from its events, advancing the index within a
 *  time budget. Null when the chain cannot be read at all. */
export function registryIndex(chainId: number, registry: string): Promise<RegistryIndex | null> {
  const address = registry.toLowerCase() as `0x${string}`;
  const key = `registry-index/${chainId}-${address}`;
  const running = inFlight.get(key);
  if (running) return running;
  const work = (async (): Promise<RegistryIndex | null> => {
    const deadline = Date.now() + BUDGET_MS;
    const c = client(chainId);
    const store = await docStore("records").catch(() => null);
    let head: number;
    try {
      head = Number(await c.getBlockNumber());
    } catch {
      const known = await load(store, key);
      return known ? { rows: known.rows, complete: known.bottom <= known.deployBlock } : null;
    }
    let doc = await load(store, key);
    if (!doc) {
      const deployBlock = await findDeployBlock(c, address, head);
      doc = { deployBlock, bottom: head + 1, top: head, rows: [] };
    }
    // Newest first: everything since the last scan.
    const fresh = head > doc.top ? await scanDown(c, address, doc.top + 1, head, deadline) : null;
    const top = fresh && fresh.lowest <= doc.top + 1 ? head : doc.top;
    const freshRows = fresh?.rows ?? [];
    // Then further back into history with whatever time is left.
    const older =
      doc.bottom > doc.deployBlock
        ? await scanDown(c, address, doc.deployBlock, doc.bottom - 1, deadline)
        : null;
    const saved = await save(store, key, {
      deployBlock: doc.deployBlock,
      bottom: older ? older.lowest : doc.bottom,
      top,
      rows: merge(doc.rows, [...freshRows, ...(older?.rows ?? [])]),
    }).catch(() => null);
    const final = saved ?? doc;
    return { rows: final.rows, complete: final.bottom <= final.deployBlock };
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, work as Promise<RegistryIndex>);
  return work;
}
