// .qie names, resolved on the server and cached.
//
// A wallet's name is not readable from the QIE ID contract: it lives in the
// calldata of the registration that minted the token (see identity.ts). Done
// from the browser that meant a dozen explorer calls per wallet, each relayed
// through this server, about 20 seconds before a dashboard showed a name.
// Here the same lookups run server-side, in parallel, straight to the
// explorer and RPC, and the answer is kept:
//
//   - in memory, for this instance;
//   - in Netlify Blobs when on Netlify, so a cold instance does not start
//     from nothing and every visitor shares one lookup per wallet.
//
// A name found is kept for a day: a .qie name changing hands is rare, and the
// contract check that proves ownership is what costs the time. "No name" is
// kept for 30 minutes, so a wallet that just registered one shows it soon.

import { createPublicClient, fallback, http } from "viem";
import { chainConfig, qieMainnet } from "@/lib/chains";
import { qieIdAddress, isContractConfigured } from "@/lib/contracts";
import { explorerApiUrl, fetchExplorer } from "@/lib/api/explorer-fetch";
import { loadIdentity, resolvePrimaryName, type IdentitySources } from "./client";
import { QIE_ID_CHAIN_ID, qieIdAbi, type QieIdentity, type ResolvedName } from "./identity";

const ZERO = "0x0000000000000000000000000000000000000000";
const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const FOUND_TTL_MS = 24 * 60 * 60 * 1000;
const NONE_TTL_MS = 30 * 60 * 1000;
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

let rpc: ReturnType<typeof createPublicClient> | null = null;
function client() {
  return (rpc ??= createPublicClient({
    chain: qieMainnet,
    transport: fallback(qieMainnet.rpcUrls.default.http.map((url) => http(url))),
  }));
}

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

// --- cache --------------------------------------------------------------

interface Cached<T> {
  /** When the value was resolved. */
  at: number;
  /** When a found name's ownership was last confirmed. */
  checkedAt?: number;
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
      const store = getStore({ name: "qie-names" });
      return {
        get: async (key) => (await store.get(key, { type: "text" })) ?? null,
        set: async (key, value) => {
          await store.set(key, value);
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
  const entry: Cached<T> = { at, checkedAt: Date.now(), value };
  remember(key, entry);
  const store = await shelf();
  // Awaited, so a serverless function does not freeze before the write leaves.
  if (store) await store.set(key, JSON.stringify(entry)).catch(() => {});
}

// --- failures -------------------------------------------------------------

/** The same sources, noting whether any call failed. resolvePrimaryName and
 *  loadIdentity treat a failed call as "nothing there" so a page still gets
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

/** For tests: swap the chain and explorer for fakes. */
export function setNameSources(fn: ((address: string) => IdentitySources) | null) {
  sourcesFor = fn ?? serverSources;
}

/** How old a cached name may be before its ownership is checked again. */
const RECHECK_MS = 10 * 60 * 1000;

/** null: no name. undefined: could not tell (a lookup failed). */
type Answer = ResolvedName | null | undefined;

async function stillOwned(address: string, name: ResolvedName): Promise<boolean | undefined> {
  const contract = qieIdAddress(QIE_ID_CHAIN_ID);
  try {
    const owner = (await client().readContract({
      address: contract,
      abi: qieIdAbi,
      functionName: "ownerOf",
      args: [BigInt(name.tokenId)],
    })) as string;
    return owner.toLowerCase() === address;
  } catch {
    return undefined;
  }
}

async function resolve(address: string): Promise<Answer> {
  const key = `name:${address}`;
  const hit = await readCache<ResolvedName | null>(key);
  if (hit) {
    const age = Date.now() - hit.at;
    if (hit.value === null && age < NONE_TTL_MS) return null;
    if (hit.value && age < FOUND_TTL_MS) {
      if (Date.now() - (hit.checkedAt ?? hit.at) < RECHECK_MS) return hit.value;
      // Not confirmed for a few minutes: one contract read confirms the
      // wallet still holds that name, so a name that was sold stops showing
      // within minutes. The original resolve time is kept, so a full lookup
      // still runs once FOUND_TTL_MS is up (a newly registered name is then
      // picked up even while the old one is still held).
      const owned = await stillOwned(address, hit.value);
      if (owned) {
        await writeCache(key, hit.value, hit.at);
        return hit.value;
      }
      if (owned === undefined) return hit.value; // RPC hiccup: keep the last answer
    }
  }
  const t = tracked(sourcesFor(address));
  const name = await resolvePrimaryName(t.sources, address);
  if (t.failed()) return name ?? undefined;
  await writeCache(key, name);
  return name;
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
  const job = resolve(a)
    .catch(() => undefined)
    .finally(() => inFlight.delete(a));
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
  // A few wallets at a time: each lookup is itself several parallel explorer
  // calls, and a long list must not open hundreds at once.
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
