// .qie names, resolved on the server and cached.
//
// The name shown for a wallet comes from QIE's own contracts, the way QIE
// documents it (see official.ts): the owner's default name, else its free
// name, shown only once it resolves forward to the same wallet. That is a
// handful of RPC calls, so it runs here, in parallel, and the answer is kept:
//
//   - in memory, for this instance;
//   - in Netlify Blobs when on Netlify, so a cold instance does not start
//     from nothing and every visitor shares one lookup per wallet.
//
// A name found is kept for 15 minutes and "no name" for 10, so a name the
// owner changes or newly registers shows up soon. A lookup that failed is
// never cached.
//
// The full identity (every name a wallet holds, wallet age) still comes from
// the QIE ID token and the explorer: see client.ts.

import { createPublicClient, fallback, http } from "viem";
import { chainConfig, qieMainnet } from "@/lib/chains";
import { qieIdAddress, isContractConfigured } from "@/lib/contracts";
import { explorerApiUrl, fetchExplorer } from "@/lib/api/explorer-fetch";
import { isContractRevert } from "@/lib/marketplace/listing-files";
import { loadIdentity, type IdentitySources } from "./client";
import {
  QIE_DEFAULT_NAME,
  QIE_RECORD_STORES,
  QIE_WALLET_REGISTRY,
  officialPrimaryName,
  recordStoreAbi,
  reverseAbi,
  type OfficialSources,
} from "./official";
import { QIE_ID_CHAIN_ID, qieIdAbi, type QieIdentity, type ResolvedName } from "./identity";

const ZERO = "0x0000000000000000000000000000000000000000";
const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const FOUND_TTL_MS = 15 * 60 * 1000;
const NONE_TTL_MS = 10 * 60 * 1000;
const IDENTITY_TTL_MS = 10 * 60 * 1000;
const MEMORY_MAX = 5_000;

type Transfer = {
  from?: { hash?: string };
  to?: { hash?: string };
  total?: { token_id?: string };
  token?: { address_hash?: string; address?: string };
  transaction_hash?: string;
  timestamp?: string;
};

// Short timeouts, no per-node retries: a name is a label, and one slow QIE
// RPC with viem's defaults (10 s and three retries per node, five nodes)
// outlasted the hosting's 30 s function limit, so the whole batch failed. A
// node that does not answer in 4 s is skipped for the next.
let rpc: ReturnType<typeof createPublicClient> | null = null;
function client() {
  return (rpc ??= createPublicClient({
    chain: qieMainnet,
    transport: fallback(
      qieMainnet.rpcUrls.default.http.map((url) => http(url, { timeout: 4_000, retryCount: 0 })),
    ),
  }));
}

/** How long one wallet's name may take before it is "unknown for now". */
export const NAME_BUDGET_MS = 9_000;

async function explorer(path: string): Promise<Record<string, unknown>> {
  const url = explorerApiUrl(chainConfig(QIE_ID_CHAIN_ID).explorerUrl, path);
  if (!url) throw new Error("Unsupported explorer path");
  const res = await fetchExplorer(url, {
    headers: { accept: "application/json" },
    redirect: "manual",
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`explorer ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

/** The same sources the browser used, from the server. */
export function serverSources(address: string): IdentitySources {
  const contract = qieIdAddress(QIE_ID_CHAIN_ID);
  const configured = isContractConfigured(contract);
  const owner = address as `0x${string}`;
  // One fetch per token serves both "which transaction minted it" and "who
  // was it minted to".
  const mints = new Map<string, Promise<Transfer | null>>();
  const mintOf = (tokenId: string) => {
    let m = mints.get(tokenId);
    if (!m) {
      m = explorer(`/tokens/${contract}/instances/${tokenId}/transfers`).then(
        (d) => mintsOf((d as { items?: Transfer[] }).items)[0] ?? null,
      );
      mints.set(tokenId, m);
    }
    return m;
  };
  const mintsOf = (items: Transfer[] | undefined) =>
    (items ?? []).filter(
      (t) =>
        (t.from?.hash ?? "").toLowerCase() === ZERO &&
        (t.token?.address_hash ?? t.token?.address ?? contract).toLowerCase() ===
          contract.toLowerCase(),
    );
  return {
    nameCount: async () => {
      if (!configured) return 0;
      const n = await client().readContract({
        address: contract,
        abi: qieIdAbi,
        functionName: "balanceOf",
        args: [owner],
      });
      return Number(n ?? 0n);
    },
    tokenIds: async (count) => {
      if (!configured) return [];
      const ids = await Promise.all(
        Array.from({ length: count }, (_, i) =>
          client().readContract({
            address: contract,
            abi: qieIdAbi,
            functionName: "tokenOfOwnerByIndex",
            args: [owner, BigInt(i)],
          }),
        ),
      );
      // A failed read throws (so the lookup is not cached), rather than
      // quietly returning fewer names than the wallet holds.
      return ids.map((id) => id.toString());
    },
    mintTx: async (tokenId) => (await mintOf(tokenId))?.transaction_hash ?? null,
    mintedTo: async (tokenId) => {
      // A token traded more times than the explorer's first page shows has
      // its mint further back: unknown, which hides the name from display
      // without counting as a failed lookup.
      const mint = await mintOf(tokenId);
      return mint?.to?.hash ?? null;
    },
    isContract: async () => {
      const code = await client().getCode({ address: owner });
      return !!code && code !== "0x";
    },
    mintedIn: async (txHash) => {
      const d = (await explorer(`/transactions/${txHash}/token-transfers`)) as {
        items?: Transfer[];
      };
      return mintsOf(d.items)
        .map((t) => t.total?.token_id)
        .filter((id): id is string => !!id);
    },
    txInput: async (txHash) => {
      const d = (await explorer(`/transactions/${txHash}`)) as { raw_input?: string };
      return d.raw_input ?? null;
    },
    firstSeenAt: async () => {
      // First ACTIVITY, not first outgoing transaction: a wallet that has
      // only ever received has no transactions at all.
      const stamps: number[] = [];
      const collect = (items: Transfer[] | undefined) => {
        for (const t of items ?? []) {
          const ms = t.timestamp ? new Date(t.timestamp).getTime() : NaN;
          if (Number.isFinite(ms)) stamps.push(ms);
        }
      };
      const [txs, transfers] = await Promise.all([
        explorer(`/addresses/${address}/transactions`),
        explorer(`/addresses/${address}/token-transfers`),
      ]);
      collect((txs as { items?: Transfer[] }).items);
      collect((transfers as { items?: Transfer[] }).items);
      return stamps.length ? Math.min(...stamps) : null;
    },
  };
}

/** QIE's documented resolution, over the mainnet RPCs. A revert is an
 *  answer (no name, or an expired free ID); anything else is an outage and
 *  is thrown, so it is not cached as "no name". */
export function officialSources(): OfficialSources {
  const read = async <T>(fn: () => Promise<T>, onRevert: T): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (isContractRevert(err)) return onRevert;
      throw err;
    }
  };
  const reverse = (functionName: "resolve" | "userDomain", owner: string) =>
    read(
      () =>
        client().readContract({
          address: functionName === "resolve" ? QIE_DEFAULT_NAME : QIE_WALLET_REGISTRY,
          abi: reverseAbi,
          functionName,
          args: [owner as `0x${string}`],
        }) as Promise<string>,
      "",
    );
  return {
    defaultName: (owner) => reverse("resolve", owner),
    freeName: (owner) => reverse("userDomain", owner),
    forward: async (name) => {
      for (const store of QIE_RECORD_STORES) {
        const qie = await read(
          () =>
            client().readContract({
              address: store.address,
              abi: recordStoreAbi,
              functionName: "resolveCurrency",
              args: [name, "qie"],
            }) as Promise<string>,
          ZERO,
        );
        if (qie && qie.toLowerCase() !== ZERO) return { address: qie, paid: store.paid };
        const evm = await read(
          () =>
            client().readContract({
              address: store.address,
              abi: recordStoreAbi,
              functionName: "resolveMetadata",
              args: [name, "evm"],
            }) as Promise<string>,
          "",
        );
        if (ADDRESS.test(evm) && evm.toLowerCase() !== ZERO) {
          return { address: evm, paid: store.paid };
        }
      }
      return null;
    },
  };
}

// --- cache --------------------------------------------------------------

interface Cached<T> {
  /** When the value was resolved. */
  at: number;
  value: T;
}

interface Shelf {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

let shelfPromise: Promise<Shelf | null> | null = null;
/** Netlify Blobs when this runs on Netlify; nothing (memory only) elsewhere. */
function shelf(): Promise<Shelf | null> {
  return (shelfPromise ??= (async () => {
    if (!process.env.NETLIFY_BLOBS_CONTEXT && !process.env.NETLIFY && !process.env.SITE_ID) {
      return null;
    }
    try {
      const { getStore } = await import("@netlify/blobs");
      // Fresh per call: the Blobs token a handle copies expires.
      const store = () => getStore({ name: "qie-names" });
      return {
        get: async (key) => (await store().get(key, { type: "text" })) ?? null,
        set: async (key, value) => {
          await store().set(key, value);
        },
      };
    } catch {
      return null;
    }
  })());
}

const memory = new Map<string, Cached<unknown>>();

function remember(key: string, entry: Cached<unknown>) {
  // Least recently used first out: re-inserting moves a key to the end, and
  // only a NEW key past the cap evicts the oldest.
  if (memory.has(key)) memory.delete(key);
  else if (memory.size >= MEMORY_MAX) memory.delete(memory.keys().next().value as string);
  memory.set(key, entry);
}

async function readCache<T>(key: string): Promise<Cached<T> | undefined> {
  const hit = memory.get(key) as Cached<T> | undefined;
  if (hit) return hit;
  const store = await shelf();
  if (!store) return undefined;
  try {
    const raw = await store.get(key);
    if (!raw) return undefined;
    const stored = JSON.parse(raw) as Cached<T>;
    remember(key, stored);
    return stored;
  } catch {
    return undefined; // a broken cache entry is a miss
  }
}

async function writeCache<T>(key: string, value: T, at = Date.now()): Promise<void> {
  const entry: Cached<T> = { at, value };
  remember(key, entry);
  const store = await shelf();
  // Awaited, so a serverless function does not freeze before the write leaves.
  if (store) await store.set(key, JSON.stringify(entry)).catch(() => {});
}

// --- failures -------------------------------------------------------------

/** The same sources, noting whether any call failed. loadIdentity treats a failed call as "nothing there" so a page still gets
 *  an answer, but that answer may be missing a name, so it is not cached:
 *  a timeout must not become "no name" for every visitor for half an hour. */
function tracked(sources: IdentitySources): { sources: IdentitySources; failed: () => boolean } {
  let failed = false;
  const wrap =
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    (...args: A) =>
      fn(...args).catch((err) => {
        failed = true;
        throw err;
      });
  const out = {} as IdentitySources;
  for (const [key, fn] of Object.entries(sources)) {
    if (typeof fn === "function") {
      (out as unknown as Record<string, unknown>)[key] = wrap(
        fn as (...args: unknown[]) => Promise<unknown>,
      );
    }
  }
  return { sources: out, failed: () => failed };
}

// --- names ----------------------------------------------------------------

let sourcesFor: (address: string) => IdentitySources = serverSources;
let official: () => OfficialSources = officialSources;

/** For tests: swap the chain and explorer behind identity() for fakes. */
export function setNameSources(fn: ((address: string) => IdentitySources) | null) {
  sourcesFor = fn ?? serverSources;
}

/** For tests: swap QIE's contracts behind primaryName() for fakes. */
export function setOfficialSources(fn: (() => OfficialSources) | null) {
  official = fn ?? officialSources;
}

/** null: no name. undefined: could not tell (a lookup failed). */
type Answer = ResolvedName | null | undefined;

async function resolve(address: string): Promise<Answer> {
  // "qie-name:" rather than the old "name:" key: answers from the earlier
  // NFT-and-explorer method are not reused.
  const key = `qie-name:${address}`;
  const hit = await readCache<ResolvedName | null>(key);
  if (hit) {
    const age = Date.now() - hit.at;
    if (hit.value === null ? age < NONE_TTL_MS : age < FOUND_TTL_MS) return hit.value;
  }
  try {
    const name = await officialPrimaryName(official(), address);
    await writeCache(key, name);
    return name;
  } catch {
    // The chain could not be asked: the last known answer, if any, beats
    // none, and nothing new is cached.
    return hit ? hit.value : undefined;
  }
}

/** Lookups in flight, so concurrent requests for one wallet share one. */
const inFlight = new Map<string, Promise<Answer>>();

/** The one name to show for a wallet: null when it has none, undefined when
 *  that could not be determined right now. */
export function primaryName(address: string): Promise<Answer> {
  if (!ADDRESS.test(address)) return Promise.resolve(null);
  const a = address.toLowerCase();
  const running = inFlight.get(a);
  if (running) return running;
  // Over budget: unknown for now (not "no name"), so nothing is cached and
  // the browser asks again later, and a batch answers within the function
  // limit even when an RPC is slow.
  const job = Promise.race([
    resolve(a).catch(() => undefined),
    new Promise<undefined>((r) => setTimeout(() => r(undefined), NAME_BUDGET_MS)),
  ]).finally(() => inFlight.delete(a));
  inFlight.set(a, job);
  return job;
}

/** Names for many wallets at once, keyed by lowercased address. A wallet
 *  whose lookup failed is left out, so the browser asks again later rather
 *  than remembering "no name". */
export async function primaryNames(
  addresses: string[],
): Promise<Record<string, ResolvedName | null>> {
  const unique = [...new Set(addresses.filter((a) => ADDRESS.test(a)).map((a) => a.toLowerCase()))];
  const out: Record<string, ResolvedName | null> = {};
  // A few wallets at a time: each lookup is itself several RPC calls, and a long list must not open hundreds at once.
  const WIDTH = 8;
  for (let i = 0; i < unique.length; i += WIDTH) {
    const batch = unique.slice(i, i + WIDTH);
    const names = await Promise.all(batch.map((a) => primaryName(a)));
    batch.forEach((a, j) => {
      if (names[j] !== undefined) out[a] = names[j] as ResolvedName | null;
    });
  }
  return out;
}

/** A wallet's full QIE identity (every name, wallet age), cached briefly.
 *  Null when it could not be read completely. */
export async function identity(address: string): Promise<QieIdentity | null> {
  if (!ADDRESS.test(address)) return null;
  const a = address.toLowerCase();
  const key = `identity:${a}`;
  const hit = await readCache<QieIdentity>(key);
  if (hit && Date.now() - hit.at < IDENTITY_TTL_MS) return hit.value;
  const t = tracked(sourcesFor(a));
  const value = await loadIdentity(a, t.sources);
  if (!t.failed()) await writeCache(key, value);
  return value;
}

/** For tests. */
export function clearNameCache() {
  memory.clear();
  inFlight.clear();
  shelfPromise = null;
}
