// What ProjectRegistry holds, rebuilt from its transactions when the contract
// itself cannot be asked.
//
// The testnet ProjectRegistry (0x75d7…a27b) was compiled for an EVM newer than
// QIE's: `getDeployments` copies memory with MCOPY (0x5e), which QIE does not
// have, so every call reverts with "invalid opcode". Recording still works
// (recordDeployment does not use MCOPY), so the data is all on chain; only the
// read is broken. Every successful recordDeployment carries its full arguments
// in calldata, so the explorer's transaction list is a faithful copy of what
// getDeployments would return. Mainnet's registry answers normally and is read
// directly; this is the fallback for any registry that does not.
//
// The same transactions feed the leaderboard. A contract registered twice is
// still one contract: counts are of distinct contracts per wallet, so
// registering the same address again cannot raise a rank.

import { decodeFunctionData } from "viem";
import { projectRegistryAbi } from "../abis/projectRegistry";

/** recordDeployment(address,string,string,string,string) */
export const RECORD_DEPLOYMENT_SELECTOR = "0x4311b312";

export interface RegistryDeployment {
  contractAddress: string;
  templateId: string;
  projectName: string;
  network: string;
  /** Seconds, as the registry stores it. */
  deployedAt: bigint;
  txHash: string;
}

/** One row of an explorer `txlist` answer (Etherscan-compatible). */
export interface ExplorerTx {
  hash?: string;
  from: string;
  to?: string;
  input?: string;
  isError?: string;
  txreceipt_status?: string;
  timeStamp?: string;
}

/** The arguments of a recordDeployment call, or null for anything else. */
export function decodeRegistration(
  input: string | undefined,
): Omit<RegistryDeployment, "deployedAt"> | null {
  if (!input || !input.toLowerCase().startsWith(RECORD_DEPLOYMENT_SELECTOR)) return null;
  try {
    const { functionName, args } = decodeFunctionData({
      abi: projectRegistryAbi,
      data: input as `0x${string}`,
    });
    if (functionName !== "recordDeployment" || !args) return null;
    const [contractAddress, templateId, projectName, network, txHash] = args as readonly [
      string,
      string,
      string,
      string,
      string,
    ];
    return { contractAddress, templateId, projectName, network, txHash };
  } catch {
    return null;
  }
}

/** A successful recordDeployment sent to `registry`. A reverted transaction
 *  recorded nothing, and counting it would let anyone add entries with
 *  failed transactions. */
function isRegistration(t: ExplorerTx, registry: string): boolean {
  if (t.to?.toLowerCase() !== registry.toLowerCase()) return false;
  if (!(t.input ?? "").toLowerCase().startsWith(RECORD_DEPLOYMENT_SELECTOR)) return false;
  if (t.isError !== undefined && t.isError !== "0") return false;
  if (t.txreceipt_status !== undefined && t.txreceipt_status !== "" && t.txreceipt_status !== "1")
    return false;
  return true;
}

/** The successful recordDeployment calls among `txs`, each decoded. */
export function registrations(
  txs: ExplorerTx[],
  registry: string,
): Array<{ tx: ExplorerTx; args: Omit<RegistryDeployment, "deployedAt"> }> {
  const out: Array<{ tx: ExplorerTx; args: Omit<RegistryDeployment, "deployedAt"> }> = [];
  for (const tx of txs) {
    if (!isRegistration(tx, registry)) continue;
    const args = decodeRegistration(tx.input);
    if (args) out.push({ tx, args });
  }
  return out;
}

/** `deployer`'s registry entries from their transactions, oldest first (the
 *  order getDeployments returns). Repeat registrations of one contract keep
 *  the first. */
export function deploymentsFromTxs(
  txs: ExplorerTx[],
  registry: string,
  deployer: string,
): RegistryDeployment[] {
  const mine = txs
    .filter((t) => t.from.toLowerCase() === deployer.toLowerCase() && isRegistration(t, registry))
    .sort((a, b) => Number(a.timeStamp ?? 0) - Number(b.timeStamp ?? 0));
  const seen = new Set<string>();
  const out: RegistryDeployment[] = [];
  for (const t of mine) {
    const args = decodeRegistration(t.input);
    if (!args) continue;
    const key = args.contractAddress.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...args, deployedAt: BigInt(t.timeStamp ?? 0) });
  }
  return out;
}

/** Repeat registrations of one contract collapsed to the first, keeping the
 *  registry's order. For entries read straight from getDeployments. */
export function dedupeDeployments<T extends { contractAddress: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    const key = r.contractAddress.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Distinct contracts registered per wallet, from the registry's own
 *  transaction list, optionally within a time window (ms). */
export function registrationCounts(
  txs: ExplorerTx[],
  registry: string,
  window?: { since: number; until: number },
): Record<string, number> {
  const contracts = new Map<string, Set<string>>();
  for (const t of txs) {
    if (!isRegistration(t, registry)) continue;
    if (window) {
      const at = Number(t.timeStamp ?? 0) * 1000;
      if (at < window.since || at >= window.until) continue;
    }
    const args = decodeRegistration(t.input);
    // Undecodable calldata still came from a successful call; count it by
    // its hash so it is not lost, and not merged with anything else.
    const key = args ? args.contractAddress.toLowerCase() : `tx:${t.hash ?? Math.random()}`;
    const from = t.from.toLowerCase();
    let set = contracts.get(from);
    if (!set) contracts.set(from, (set = new Set()));
    set.add(key);
  }
  const counts: Record<string, number> = {};
  for (const [from, set] of contracts) counts[from] = set.size;
  return counts;
}

/** Fetches an explorer txlist page by page until a short page, the page cap,
 *  or the overall deadline. `partial` is true when it stopped before the end,
 *  so callers can say the answer is incomplete rather than pretend it is not.
 *  Returns null when not even the first page could be read. */
export async function fetchTxPages(input: {
  url: (page: number, offset: number) => string;
  fetchJson: (url: string) => Promise<unknown>;
  pageSize?: number;
  maxPages?: number;
  deadlineMs?: number;
  now?: () => number;
}): Promise<{ txs: ExplorerTx[]; partial: boolean } | null> {
  const pageSize = input.pageSize ?? 1000;
  const maxPages = input.maxPages ?? 5;
  const now = input.now ?? Date.now;
  const stopAt = now() + (input.deadlineMs ?? 15_000);
  const txs: ExplorerTx[] = [];
  for (let page = 1; page <= maxPages; page++) {
    let json: unknown;
    try {
      json = await input.fetchJson(input.url(page, pageSize));
    } catch {
      return page === 1 ? null : { txs, partial: true };
    }
    const result = (json as { result?: unknown } | null)?.result;
    if (!Array.isArray(result)) {
      // Etherscan-style "No transactions found" answers with an empty result
      // and status 0; anything else that is not a list is a failure.
      const message = String((json as { message?: unknown } | null)?.message ?? "");
      if (/no transactions found/i.test(message)) return { txs, partial: false };
      return page === 1 ? null : { txs, partial: true };
    }
    txs.push(...(result as ExplorerTx[]));
    if (result.length < pageSize) return { txs, partial: false };
    if (now() >= stopAt) return { txs, partial: true };
  }
  return { txs, partial: true };
}
