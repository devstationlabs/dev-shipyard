import { keccak256, toBytes } from "viem";
import { chainConfig } from "@/lib/chains";
import { isContractConfigured, marketplaceAddress, marketplaceDeployBlock } from "@/lib/contracts";
import { fetchExplorer } from "@/lib/api/explorer-fetch";
import { TtlCache } from "@/lib/api/ttl-cache";

// DevStationMarketplace's events, from the explorer's indexed logs. The node's
// own eth_getLogs only serves about 10,000 blocks at a time on QIE, so a whole
// history comes from the explorer instead: one paged request per event type,
// shared (and cached) by the leaderboard and every builder's dashboard.
//
// Purchase, deploy and tip events share a layout: (uint256 indexed id, address
// indexed actor, address indexed creator, uint8 currency, uint256 amount, …),
// where the actor is the buyer, the deployer or the tipper. Purchases and
// deploys also carry the fee DevStation kept.

const SIGNATURES = {
  Purchased: "Purchased(uint256,address,address,uint8,uint256,uint256)",
  DeployRecorded: "DeployRecorded(uint256,address,address,uint8,uint256,uint256)",
  Tipped: "Tipped(uint256,address,address,uint8,uint256)",
} as const;
const PUBLISHED_SIGNATURE =
  "ListingPublished(uint256,address,uint8,uint8,uint8,uint256,string,bytes32)";

export type MarketEventName = keyof typeof SIGNATURES;

export interface MarketEvent {
  id: number;
  /** Lowercased buyer, deployer or tipper. */
  actor: string;
  /** Lowercased listing creator. */
  creator: string;
  /** 0 QIE, 1 QUSDC. */
  currency: number;
  /** Paid (purchases, deploys) or tipped, in the currency's smallest unit. */
  amount: bigint;
  /** DevStation's fee out of `amount` (0 for tips, which carry none). */
  fee: bigint;
  txHash: string;
  /** When it happened (ms), when the explorer says. */
  at?: number;
}

export interface PublishedEvent {
  id: number;
  creator: string;
  currency: number;
  price: bigint;
  txHash: string;
  at?: number;
}

const TOPIC: Record<MarketEventName, string> = {
  Purchased: keccak256(toBytes(SIGNATURES.Purchased)),
  DeployRecorded: keccak256(toBytes(SIGNATURES.DeployRecorded)),
  Tipped: keccak256(toBytes(SIGNATURES.Tipped)),
};
const PUBLISHED_TOPIC = keccak256(toBytes(PUBLISHED_SIGNATURE));

/** Explorer pages of 1000 logs; 10 pages is 10,000 events of one kind. */
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;
const DEADLINE_MS = 15_000;

export interface RawLog {
  topics?: string[];
  data?: string;
  transactionHash?: string;
  timeStamp?: string;
}

const address = (topic: string) => `0x${topic.slice(-40)}`.toLowerCase();
const word = (data: string, index: number) =>
  BigInt(`0x${data.slice(2 + 64 * index, 2 + 64 * (index + 1)) || "0"}`);
const when = (log: RawLog) => (log.timeStamp ? Number(BigInt(log.timeStamp)) * 1000 : undefined);

/** Purchase, deploy or tip logs as events; malformed logs are skipped. */
export function parseMarketLogs(name: MarketEventName, logs: RawLog[]): MarketEvent[] {
  return logs
    .filter((log) => (log.topics?.length ?? 0) >= 4 && typeof log.data === "string")
    .map((log) => ({
      id: Number(BigInt(log.topics![1])),
      actor: address(log.topics![2]),
      creator: address(log.topics![3]),
      currency: Number(word(log.data!, 0)),
      amount: word(log.data!, 1),
      fee: name === "Tipped" ? 0n : word(log.data!, 2),
      txHash: log.transactionHash ?? "",
      at: when(log),
    }));
}

/** ListingPublished logs. Data words: kind, currency, model, price, … */
export function parsePublishedLogs(logs: RawLog[]): PublishedEvent[] {
  return logs
    .filter((log) => (log.topics?.length ?? 0) >= 3 && typeof log.data === "string")
    .map((log) => ({
      id: Number(BigInt(log.topics![1])),
      creator: address(log.topics![2]),
      currency: Number(word(log.data!, 1)),
      price: word(log.data!, 3),
      txHash: log.transactionHash ?? "",
      at: when(log),
    }));
}

/** Every page of the explorer's logs for one topic, or null when the first
 *  page could not be read. A page cap or deadline that cuts the history short
 *  also returns null: a total missing its newest events must not be shown as
 *  the total. */
export async function fetchLogPages(
  url: (page: number) => string,
  fetchJson: (url: string) => Promise<unknown> = defaultFetchJson,
  now: () => number = Date.now,
): Promise<RawLog[] | null> {
  const stopAt = now() + DEADLINE_MS;
  const logs: RawLog[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    let json: { result?: unknown; message?: unknown } | null;
    try {
      json = (await fetchJson(url(page))) as typeof json;
    } catch {
      return null;
    }
    const result = json?.result;
    if (!Array.isArray(result)) {
      // "No logs found" can come back with a null result.
      if (/no (logs|records) found/i.test(String(json?.message ?? ""))) return logs;
      return null;
    }
    logs.push(...(result as RawLog[]));
    if (result.length < PAGE_SIZE) return logs;
    if (now() >= stopAt) return null;
  }
  return null;
}

async function defaultFetchJson(url: string): Promise<unknown> {
  const resp = await fetchExplorer(url);
  if (!resp.ok) throw new Error(`explorer answered ${resp.status}`);
  return resp.json();
}

// One minute; failures are not kept, so the next request tries again.
const cache = new TtlCache<RawLog[] | null>(60_000, 32);

function logsFor(chainId: number, topic0: string): Promise<RawLog[] | null> {
  const contract = marketplaceAddress(chainId);
  const fromBlock = marketplaceDeployBlock(chainId);
  if (!isContractConfigured(contract) || fromBlock === null) return Promise.resolve(null);
  const api = chainConfig(chainId).explorerApiUrl;
  return cache.getOrLoad(
    `${chainId}:${topic0}`,
    () =>
      fetchLogPages(
        (page) =>
          `${api}?module=logs&action=getLogs&address=${contract}&topic0=${topic0}&fromBlock=${fromBlock}&toBlock=latest&page=${page}&offset=${PAGE_SIZE}`,
      ),
    (v) => v !== null,
  );
}

/** Every `name` event on the chain's marketplace, or null when the marketplace
 *  is not deployed there or the explorer could not answer. */
export async function marketplaceEvents(
  chainId: number,
  name: MarketEventName,
): Promise<MarketEvent[] | null> {
  const logs = await logsFor(chainId, TOPIC[name]);
  return logs ? parseMarketLogs(name, logs) : null;
}

/** Every listing published on the chain's marketplace, or null. */
export async function marketplacePublished(chainId: number): Promise<PublishedEvent[] | null> {
  const logs = await logsFor(chainId, PUBLISHED_TOPIC);
  return logs ? parsePublishedLogs(logs) : null;
}
