import { chainConfig } from "@/lib/chains";
import { fetchExplorer } from "@/lib/api/explorer-fetch";
import { fetchTxPages, type ExplorerTx } from "@/lib/api/registry-history";
import { TtlCache } from "@/lib/api/ttl-cache";

// An address's explorer transaction list, paged and cached. The leaderboard,
// every profile, the Projects page and the builder overview read the same
// lists (a wallet's own, and each registry's), so one minute of caching
// turns a dozen identical scans into one.

async function explorerJson(url: string): Promise<unknown> {
  const resp = await fetchExplorer(url);
  if (!resp.ok) throw new Error(`explorer answered ${resp.status}`);
  return resp.json();
}

const cache = new TtlCache<{ txs: ExplorerTx[]; partial: boolean } | null>(60_000, 300);

/** `address`'s txlist, newest first, up to 5 pages of 1000: when the cap is
 *  hit it is the oldest history that is left out, never the latest. Null when
 *  the explorer did not answer (not cached, so the next caller tries again). */
export function explorerTxList(
  chainId: number,
  address: string,
): Promise<{ txs: ExplorerTx[]; partial: boolean } | null> {
  const api = chainConfig(chainId).explorerApiUrl;
  return cache.getOrLoad(
    `${chainId}:${address.toLowerCase()}`,
    () =>
      fetchTxPages({
        url: (page, offset) =>
          `${api}?module=account&action=txlist&address=${address}&sort=desc&page=${page}&offset=${offset}`,
        fetchJson: explorerJson,
        pageSize: 1000,
        maxPages: 5,
        deadlineMs: 12_000,
      }),
    (v) => v !== null,
  );
}
