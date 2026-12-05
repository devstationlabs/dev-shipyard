// Every transaction DevStation sends, followed to its receipt whatever page the
// person is on, and after a refresh.
//
// A transaction keeps going on chain when its page is left or reloaded, but
// the page that sent it used to be the only thing waiting for it: a contract
// deployed while the person moved on never reached Projects, and a transfer
// never showed as done. Here each one is saved the moment the wallet returns
// its hash, followed by this module (not a component), and settled once:
// a deploy is written to Projects (as PENDING at once, then DEPLOYED or
// FAILED), and the person is told the outcome if no page is showing it.

import { create } from "zustand";
import { createPublicClient, type Hex } from "viem";
import { toast } from "sonner";
import { chainById } from "@/lib/active-chain";
import { chainConfig, rpcTransport } from "@/lib/chains";
import { storage, type StoredProject } from "@/lib/storage";

export type TxKind = "deploy" | "send" | "swap" | "approve" | "label" | "listing" | "call";
export type TxStatus = "pending" | "success" | "failed" | "unknown";

/** How long a transaction is followed before it is shown as not found. */
export const FOLLOW_FOR_MS = 30 * 60_000;

/** What a deploy is saved to Projects as, besides its address and status. */
export type DeployRecord = Omit<
  StoredProject,
  "id" | "txHash" | "address" | "status" | "blockNumber" | "deployedAt" | "hasBlob"
>;

export interface TrackedTx {
  hash: Hex;
  chainId: number;
  kind: TxKind;
  /** What it does, in a few words: "Deploy Token", "Send 5 QIE". */
  title: string;
  /** Which page sent it, so that page can show it again: "editor",
   *  "tutorial:<id>", "deploy-wizard", "code-agent", "wallet". */
  origin?: string;
  from?: string;
  status: TxStatus;
  sentAt: number;
  settledAt?: number;
  contractAddress?: string;
  blockNumber?: string;
  /** A deploy's Projects record, written as PENDING when it is sent. Kept in
   *  memory only: Projects holds it (with its ABI and sources) from then on. */
  record?: DeployRecord;
}

const KEY = "devstation-transactions-v1";
const MAX = 100;

function load(): TrackedTx[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (t): t is TrackedTx =>
          !!t &&
          typeof t === "object" &&
          typeof (t as TrackedTx).hash === "string" &&
          /^0x[0-9a-fA-F]{64}$/.test((t as TrackedTx).hash) &&
          typeof (t as TrackedTx).chainId === "number" &&
          typeof (t as TrackedTx).sentAt === "number",
      )
      .slice(0, MAX);
  } catch {
    return [];
  }
}

function save(list: TrackedTx[]) {
  try {
    // The Projects record already holds a deploy's ABI and sources; the list
    // keeps only what it needs to settle and show the transaction.
    localStorage.setItem(
      KEY,
      JSON.stringify(list.slice(0, MAX).map((t) => ({ ...t, record: undefined }))),
    );
  } catch {
    /* the list still works for this visit */
  }
}

interface TxState {
  items: TrackedTx[];
  hydrated: boolean;
  hydrate(): void;
  add(tx: TrackedTx): void;
  update(hash: Hex, patch: Partial<TrackedTx>): void;
}

export const useTransactions = create<TxState>((set, get) => ({
  items: [],
  hydrated: false,
  hydrate() {
    if (get().hydrated) return;
    set({ items: load(), hydrated: true });
  },
  add(tx) {
    const hash = tx.hash.toLowerCase();
    const items = [tx, ...get().items.filter((t) => t.hash.toLowerCase() !== hash)].slice(0, MAX);
    save(items);
    set({ items });
  },
  update(hash, patch) {
    const h = hash.toLowerCase();
    const items = get().items.map((t) => (t.hash.toLowerCase() === h ? { ...t, ...patch } : t));
    save(items);
    set({ items });
  },
}));

export function findTx(hash: string): TrackedTx | undefined {
  const h = hash.toLowerCase();
  return useTransactions.getState().items.find((t) => t.hash.toLowerCase() === h);
}

/** The newest transaction a page sent, of a kind. */
export function latestFrom(origin: string, kind?: TxKind): TrackedTx | undefined {
  return useTransactions
    .getState()
    .items.find((t) => t.origin === origin && (!kind || t.kind === kind));
}

export function explorerTxUrl(chainId: number, hash: string): string {
  return `${chainConfig(chainId).explorerUrl}/tx/${hash}`;
}

// --- Projects records for deploys ---------------------------------------------

function writeProject(id: string, patch: (existing: StoredProject | undefined) => StoredProject) {
  const projects = storage.loadProjects();
  const existing = projects.find((p) => p.id.toLowerCase() === id.toLowerCase());
  const next = patch(existing);
  storage.saveProjects([next, ...projects.filter((p) => p.id.toLowerCase() !== id.toLowerCase())]);
  // The Projects page's store reads the same records.
  onProjectsChanged?.();
}

let onProjectsChanged: (() => void) | null = null;
/** Set by the app so the Projects store reloads after a write here. */
export function setProjectsChangedHandler(fn: () => void) {
  onProjectsChanged = fn;
}

function pendingProject(tx: TrackedTx): StoredProject {
  return {
    name: tx.title,
    templateId: "custom",
    templateName: "Custom Solidity",
    constructorArgs: {},
    chainId: tx.chainId,
    deployer: tx.from,
    ...tx.record,
    id: tx.hash,
    txHash: tx.hash,
    address: "",
    blockNumber: 0,
    deployedAt: tx.sentAt,
    status: "PENDING",
  };
}

// --- following ----------------------------------------------------------------

type Receipt = {
  status: "success" | "reverted";
  contractAddress?: string | null;
  gasUsed: bigint;
  blockNumber: bigint;
};

/** Hashes being followed now, so a transaction is never followed twice. */
const following = new Set<string>();
/** Hashes a page is showing: their outcome is that page's to tell. */
const watching = new Map<string, number>();

/** While a page shows a transaction itself, no toast is raised for it. */
export function watchTx(hash: string): () => void {
  const h = hash.toLowerCase();
  watching.set(h, (watching.get(h) ?? 0) + 1);
  return () => {
    const n = (watching.get(h) ?? 1) - 1;
    if (n <= 0) watching.delete(h);
    else watching.set(h, n);
  };
}

function tell(tx: TrackedTx) {
  if (watching.has(tx.hash.toLowerCase())) return;
  const view = {
    label: "View",
    onClick: () => window.open(explorerTxUrl(tx.chainId, tx.hash), "_blank", "noopener"),
  };
  if (tx.status === "success") {
    const where =
      tx.kind === "deploy" && tx.contractAddress
        ? ` at ${tx.contractAddress}. It is in Projects.`
        : ".";
    toast.success(`${tx.title}: confirmed${where}`, { action: view, duration: 10_000 });
  } else if (tx.status === "failed") {
    toast.error(`${tx.title}: failed on chain.`, { action: view, duration: 10_000 });
  } else if (tx.status === "unknown") {
    toast.warning(`${tx.title}: no confirmation yet. Check it in the explorer.`, { action: view });
  }
}

function settle(tx: TrackedTx, receipt: Receipt) {
  const ok = receipt.status === "success";
  const contractAddress = receipt.contractAddress ?? undefined;
  // A constructor that reverts still produces a receipt: no contract.
  const deployed = tx.kind === "deploy" ? ok && !!contractAddress : ok;
  const patch: Partial<TrackedTx> = {
    status: deployed ? "success" : "failed",
    contractAddress,
    blockNumber: receipt.blockNumber.toString(),
    settledAt: Date.now(),
  };
  useTransactions.getState().update(tx.hash, patch);
  const recorded = storage.loadProjects().some((p) => p.id.toLowerCase() === tx.hash.toLowerCase());
  if (tx.kind === "deploy" && (tx.record || recorded)) {
    writeProject(tx.hash, (existing) => {
      const base = existing ?? pendingProject(tx);
      // A page that recorded the deploy itself already wrote it as DEPLOYED
      // (or VERIFIED): only what is missing is filled in.
      if (existing && existing.status !== "PENDING") {
        return { ...existing, blockNumber: existing.blockNumber || Number(receipt.blockNumber) };
      }
      return deployed
        ? {
            ...base,
            address: contractAddress as string,
            blockNumber: Number(receipt.blockNumber),
            status: "DEPLOYED",
          }
        : { ...base, status: "FAILED" };
    });
  }
  tell({ ...tx, ...patch });
}

async function defaultReceipt(tx: TrackedTx, waitMs: number): Promise<Receipt | null> {
  const chain = chainById(tx.chainId);
  if (!chain) return null;
  const client = createPublicClient({ chain, transport: rpcTransport(chain) });
  try {
    return await client.waitForTransactionReceipt({ hash: tx.hash, timeout: waitMs });
  } catch {
    return null;
  }
}

/**
 * Follow a transaction to its receipt. QIE can take longer than one wait and
 * the RPC can fail for a while: it is asked again every minute until it is
 * mined or FOLLOW_FOR_MS have passed since it was sent.
 */
export async function followTx(
  tx: TrackedTx,
  deps: {
    receipt?: (tx: TrackedTx, waitMs: number) => Promise<Receipt | null>;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<void> {
  const h = tx.hash.toLowerCase();
  if (following.has(h)) return;
  following.add(h);
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const receipt = deps.receipt ?? defaultReceipt;
  try {
    let wait = 180_000;
    while (now() - tx.sentAt < FOLLOW_FOR_MS) {
      const r = await receipt(tx, wait);
      if (r) return settle(tx, r);
      wait = 30_000;
      await sleep(60_000);
    }
    useTransactions.getState().update(tx.hash, { status: "unknown", settledAt: now() });
    tell({ ...tx, status: "unknown" });
  } finally {
    following.delete(h);
  }
}

/**
 * Save a transaction the moment the wallet returns its hash, and follow it.
 * Resolves when it settles; pages may await that or keep their own wait.
 */
export function trackTx(input: {
  hash: Hex;
  chainId: number;
  kind: TxKind;
  title: string;
  origin?: string;
  from?: string;
  record?: DeployRecord;
  now?: number;
}): Promise<void> {
  const state = useTransactions.getState();
  state.hydrate();
  const tx: TrackedTx = {
    hash: input.hash,
    chainId: input.chainId,
    kind: input.kind,
    title: input.title.slice(0, 120),
    origin: input.origin,
    from: input.from?.toLowerCase(),
    status: "pending",
    sentAt: input.now ?? Date.now(),
    record: input.record,
  };
  state.add(tx);
  if (tx.kind === "deploy" && tx.record) {
    writeProject(tx.hash, (existing) => existing ?? pendingProject(tx));
  }
  return followTx(tx);
}

/** On load: follow again every transaction still pending from before. */
export function resumePendingTxs(): void {
  const state = useTransactions.getState();
  state.hydrate();
  for (const tx of state.items) {
    if (tx.status === "pending") void followTx(tx);
  }
}
