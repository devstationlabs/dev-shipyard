// What Remix sent through the DevStation wallet, shown beside Remix in the
// console. Each transaction is followed to its receipt; a contract Remix
// deployed is also saved to the person's Projects (the same record the
// Contract Editor writes), so it shows up across DevStation.

import { create } from "zustand";
import { createPublicClient, type Hex } from "viem";
import { chainById } from "@/lib/active-chain";
import { rpcTransport } from "@/lib/chains";
import { storage, type StoredProject } from "@/lib/storage";

export type RemixTxKind = "deploy" | "call" | "transfer";
export type RemixTxStatus = "pending" | "success" | "failed" | "unknown";

/** How long a transaction is followed before it is shown as not found. */
export const FOLLOW_FOR_MS = 30 * 60_000;

export interface RemixTx {
  hash: Hex;
  chainId: number;
  kind: RemixTxKind;
  from: string;
  to?: string;
  /** 4-byte selector of a call, for display. */
  selector?: string;
  status: RemixTxStatus;
  contractAddress?: string;
  /** From the receipt, as decimal strings (bigints do not survive JSON). */
  gasUsed?: string;
  blockNumber?: string;
  sentAt: number;
}

const KEY = "devstation-remix-activity-v1";
const MAX = 50;

function load(): RemixTx[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? (raw as RemixTx[]).slice(0, MAX) : [];
  } catch {
    return [];
  }
}

function save(list: RemixTx[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch {
    /* the list still works for this visit */
  }
}

export function kindOf(tx: Record<string, unknown>): RemixTxKind {
  if (!tx.to) return "deploy";
  const data = typeof tx.data === "string" ? tx.data : typeof tx.input === "string" ? tx.input : "";
  return data && data !== "0x" ? "call" : "transfer";
}

interface ActivityState {
  items: RemixTx[];
  hydrated: boolean;
  hydrate(): void;
  add(tx: RemixTx): void;
  update(hash: Hex, patch: Partial<RemixTx>): void;
  clear(): void;
}

export const useRemixActivity = create<ActivityState>((set, get) => ({
  items: [],
  hydrated: false,
  hydrate() {
    if (get().hydrated) return;
    set({ items: load(), hydrated: true });
  },
  add(tx) {
    const items = [tx, ...get().items.filter((t) => t.hash !== tx.hash)].slice(0, MAX);
    save(items);
    set({ items });
  },
  update(hash, patch) {
    const items = get().items.map((t) => (t.hash === hash ? { ...t, ...patch } : t));
    save(items);
    set({ items });
  },
  clear() {
    save([]);
    set({ items: [] });
  },
}));

/** A deployment from Remix as a DevStation project record. */
export function projectFromRemix(tx: RemixTx, contractAddress: string): StoredProject {
  return {
    id: tx.hash,
    name: "Deployed from Remix",
    templateId: "remix",
    templateName: "Remix IDE",
    address: contractAddress,
    txHash: tx.hash,
    blockNumber: 0,
    deployedAt: tx.sentAt,
    status: "DEPLOYED",
    constructorArgs: {},
    chainId: tx.chainId,
    deployer: tx.from.toLowerCase(),
  };
}

/** Record a transaction Remix sent and follow it to its receipt. */
export async function trackRemixTx(
  hash: Hex,
  chainId: number,
  tx: Record<string, unknown>,
  now = Date.now(),
): Promise<void> {
  const state = useRemixActivity.getState();
  state.hydrate();
  const entry: RemixTx = {
    hash,
    chainId,
    kind: kindOf(tx),
    from: String(tx.from ?? ""),
    to: typeof tx.to === "string" ? tx.to : undefined,
    selector:
      typeof tx.data === "string" && tx.data.length >= 10 && tx.to
        ? tx.data.slice(0, 10)
        : undefined,
    status: "pending",
    sentAt: now,
  };
  useRemixActivity.getState().add(entry);

  await followRemixTx(entry);
}

type Receipt = {
  status: "success" | "reverted";
  contractAddress?: string | null;
  gasUsed: bigint;
  blockNumber: bigint;
};

/** Apply a receipt: status, gas and block, and a deploy added to Projects. */
function settle(entry: RemixTx, receipt: Receipt) {
  const ok = receipt.status === "success";
  const contractAddress = receipt.contractAddress ?? undefined;
  useRemixActivity.getState().update(entry.hash, {
    status: ok ? "success" : "failed",
    contractAddress,
    gasUsed: receipt.gasUsed.toString(),
    blockNumber: receipt.blockNumber.toString(),
  });
  if (ok && entry.kind === "deploy" && contractAddress) {
    const record = {
      ...projectFromRemix(entry, contractAddress),
      blockNumber: Number(receipt.blockNumber),
    };
    const existing = storage.loadProjects().filter((p) => p.id !== record.id);
    storage.saveProjects([record, ...existing]);
  }
}

/**
 * Follow a transaction to its receipt. QIE can take longer than one wait, and
 * the RPC can fail for a while: it is checked again every minute until it is
 * mined or FOLLOW_FOR_MS have passed since it was sent, and only then shown as
 * not found. It used to stay "pending" for ever after one timed-out wait.
 */
/** Hashes being followed now: resuming runs on every page and on the Remix
 *  page, and a transaction is followed once. */
const following = new Set<string>();

export async function followRemixTx(
  entry: RemixTx,
  deps: {
    receipt?: (entry: RemixTx, waitMs: number) => Promise<Receipt | null>;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<void> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const receipt =
    deps.receipt ??
    (async (e: RemixTx, waitMs: number): Promise<Receipt | null> => {
      const chain = chainById(e.chainId);
      if (!chain) return null;
      const client = createPublicClient({ chain, transport: rpcTransport(chain) });
      try {
        return await client.waitForTransactionReceipt({ hash: e.hash, timeout: waitMs });
      } catch {
        return null;
      }
    });
  const key = entry.hash.toLowerCase();
  if (following.has(key)) return;
  following.add(key);
  try {
    let wait = 180_000;
    while (now() - entry.sentAt < FOLLOW_FOR_MS) {
      const r = await receipt(entry, wait);
      if (r) return settle(entry, r);
      wait = 30_000;
      await sleep(60_000);
    }
    useRemixActivity.getState().update(entry.hash, { status: "unknown" });
  } finally {
    following.delete(key);
  }
}

/** On load: pick up following the transactions still pending from before. */
export function resumePendingRemixTxs(): void {
  for (const entry of useRemixActivity.getState().items) {
    if (entry.status === "pending") void followRemixTx(entry);
  }
}
