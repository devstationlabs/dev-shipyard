import { useQuery } from "@tanstack/react-query";
import { getQieIdentity, getQieNames } from "@/lib/api/qie.functions";
import type { QieIdentity } from "@/lib/qie/identity";

// A wallet's QIE ID, resolved by DevStation's server (lib/qie/names.server.ts)
// and cached there, so every visitor shares one lookup per wallet.
//
// Names are asked for in batches: every address that renders in the same
// moment (a leaderboard, a transaction list) goes to the server as ONE request,
// rather than one per row.

const isAddress = (a: string | undefined): a is string => !!a && /^0x[a-fA-F0-9]{40}$/.test(a);

/** The name shown for a wallet. `free` marks one of the random names QIE
 *  gives new wallets, shown only when the wallet has no name it chose. */
export interface QieNameTag {
  full: string;
  free: boolean;
}

// --- batching -------------------------------------------------------------

const WINDOW_MS = 25;
/** Small batches, a few at a time: one request answers only when its slowest
 *  wallet is resolved, so smaller batches let names appear as they are found,
 *  and the cap keeps a long list from flooding the explorer on a first visit. */
const BATCH = 8;
const PARALLEL = 3;
let queue = new Map<string, Array<(v: QieNameTag | null | undefined) => void>>();
let timer: ReturnType<typeof setTimeout> | null = null;

async function send(batch: string[], pending: typeof queue) {
  let answer: Record<string, QieNameTag | null> = {};
  try {
    answer = await getQieNames({ data: { addresses: batch } });
  } catch {
    /* every address in the batch stays unknown */
  }
  for (const a of batch) {
    // Missing from the answer is "unknown" (rate-limited, or the server
    // failed), not "has no name": the query fails and asks again later.
    const value = a in answer ? answer[a] : undefined;
    for (const resolve of pending.get(a) ?? []) resolve(value);
  }
}

async function flush() {
  timer = null;
  const pending = queue;
  queue = new Map();
  const addresses = [...pending.keys()];
  const batches: string[][] = [];
  for (let i = 0; i < addresses.length; i += BATCH) batches.push(addresses.slice(i, i + BATCH));
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, batches.length) }, async () => {
      while (next < batches.length) await send(batches[next++], pending);
    }),
  );
}

function lookup(address: string): Promise<QieNameTag | null> {
  const a = address.toLowerCase();
  return new Promise((resolve, reject) => {
    const waiting = queue.get(a) ?? [];
    waiting.push((v) => (v === undefined ? reject(new Error("name unknown")) : resolve(v)));
    queue.set(a, waiting);
    timer ??= setTimeout(() => void flush(), WINDOW_MS);
  });
}

// --- hooks ----------------------------------------------------------------

/** The name to show for a wallet, or null while unknown or when it has none. */
export function useQieName(address: string | undefined): QieNameTag | null {
  const { data } = useQuery<QieNameTag | null>({
    queryKey: ["qie-name", address?.toLowerCase()],
    enabled: isAddress(address),
    // The server caches for a day; the browser keeps an answer for the visit.
    staleTime: 30 * 60 * 1000,
    gcTime: 60 * 60 * 1000,
    retry: 1,
    retryDelay: 15_000,
    queryFn: () => lookup(address!),
  });
  return data ?? null;
}

/** A wallet's full QIE identity: every name it holds, and its age. */
export function useQieIdentity(address: string | undefined) {
  return useQuery<QieIdentity | null>({
    queryKey: ["qie-identity", address?.toLowerCase()],
    enabled: isAddress(address),
    staleTime: 10 * 60 * 1000,
    retry: false,
    queryFn: () => getQieIdentity({ data: { address: address! } }),
  });
}
