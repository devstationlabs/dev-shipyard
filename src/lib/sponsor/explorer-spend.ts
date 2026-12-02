import { chainConfig } from "@/lib/chains";

interface TxListEntry {
  from?: string;
  to?: string;
  timeStamp?: string;
  gasUsed?: string;
  gasPrice?: string;
  value?: string;
}

// What a paying wallet (gas sponsor, testnet faucet) sent in the trailing 24h,
// read from the chain's explorer: the QIE it sent out and the gas it paid.
//
// This is the SECOND reading of the budget. The first, and the one that is
// atomic across instances, is the send ledger (ledger.server.ts); the stricter
// of the two applies. The explorer still matters: it sees sends from before
// the ledger existed, and anything sent from the wallet some other way.
//
// Only transactions FROM the wallet count. The account history also lists
// transfers TO it, and anyone can send dust to a public address: counting the
// page by size let ~500 dust transfers push the wallet's own sends off the
// one page that was read, after which the spend read as zero. Pages are now
// read until one reaches past the 24h cutoff; if that takes more than
// MAX_PAGES, the window cannot be covered and this throws (fail closed).
//
// Failed transactions count too: a reverted send still burns its gas.
export const PAGE_SIZE = 200;
export const MAX_PAGES = 10;
const EXPLORER_TIMEOUT_MS = 10_000;

export async function getSponsorSpendLast24hWei(
  chainId: number,
  address: `0x${string}`,
): Promise<bigint> {
  return (await getSponsorActivityLast24h(chainId, address)).spentWei;
}

/**
 * What the wallet spent in the last 24h, and who it sent to.
 *
 * Throws when the explorer cannot answer, answers with something that is not
 * a list, or the window cannot be covered in MAX_PAGES pages.
 */
export async function getSponsorActivityLast24h(
  chainId: number,
  address: `0x${string}`,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<{ spentWei: bigint; recipients: Set<string> }> {
  const api = chainConfig(chainId).explorerApiUrl;
  const self = address.toLowerCase();
  const cutoff = Math.floor(now / 1000) - 24 * 60 * 60;

  let spent = 0n;
  const recipients = new Set<string>();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url =
      `${api}?module=account&action=txlist&address=${address}` +
      `&filter_by=from&sort=desc&page=${page}&offset=${PAGE_SIZE}`;
    const resp = await fetcher(url, { signal: AbortSignal.timeout(EXPLORER_TIMEOUT_MS) });
    if (!resp.ok) throw new Error(`Explorer tx history unavailable (${resp.status})`);
    const json = (await resp.json()) as { result?: TxListEntry[] | string; message?: string };
    // Blockscout answers an empty history as "No transactions found" with an
    // empty result: that is a real (empty) answer. Anything else that is not a
    // list is an error (rate limited, "NOTOK") and must not read as zero.
    if (!Array.isArray(json.result)) {
      if (/no transactions found/i.test(json.message ?? "")) return { spentWei: spent, recipients };
      throw new Error("Explorer returned no transaction list; cannot verify the budget.");
    }
    const txs = json.result;
    let reachedCutoff = false;
    for (const t of txs) {
      const at = Number(t.timeStamp ?? 0);
      if (at < cutoff) {
        reachedCutoff = true;
        continue;
      }
      if ((t.from ?? "").toLowerCase() !== self) continue;
      spent += BigInt(t.value || "0") + BigInt(t.gasUsed || "0") * BigInt(t.gasPrice || "0");
      if (t.to) recipients.add(t.to.toLowerCase());
    }
    // A short page is the end of the history; a page reaching past the
    // cutoff covers the window (sorted newest first).
    if (reachedCutoff || txs.length < PAGE_SIZE) return { spentWei: spent, recipients };
  }
  // MAX_PAGES full pages, all inside the window: more traffic than a paying
  // wallet sends (or a flood of transfers to it). Fail closed.
  throw new WindowNotCovered();
}

export class WindowNotCovered extends Error {
  constructor() {
    super("The explorer history is too long to cover the last 24 hours; cannot verify the budget.");
  }
}
