import { qieMainnet, qieTestnet } from "../chains";
import { listingId } from "./listing";

// The marketplace across networks.
//
// DevStationMarketplace is deployed once per network, and each deployment has
// its own listings, numbered from 0. The catalog reads every deployment and
// shows the listings side by side, each tagged with the network it lives on:
// that network is where it is bought, tipped and paid for. What a buyer does
// with the files afterwards (deploy a template, clone an app) is not tied to
// it, so a purchase on Mainnet can still be deployed to Testnet.
//
// Everything here is pure, so the merging and keying rules are tested on
// their own (networks.test.ts).

/** Every network with a marketplace to read, Mainnet first. */
export const MARKET_CHAIN_IDS: readonly number[] = [qieMainnet.id, qieTestnet.id];

export type NetworkFilter = "all" | "mainnet" | "testnet";

export const NETWORK_FILTERS: ReadonlyArray<readonly [NetworkFilter, string]> = [
  ["all", "All networks"],
  ["mainnet", "Mainnet"],
  ["testnet", "Testnet"],
];

/** "Mainnet" or "Testnet" for a listing's badge; null for an item that is not
 *  tied to one network (a built-in, which deploys anywhere). */
export function networkShortName(chainId: number | null | undefined): string | null {
  if (chainId === qieMainnet.id) return "Mainnet";
  if (chainId === qieTestnet.id) return "Testnet";
  return chainId == null ? null : `Chain ${chainId}`;
}

/** The network's full name, as the wallet shows it. */
export function networkFullName(chainId: number): string {
  if (chainId === qieMainnet.id) return qieMainnet.name;
  if (chainId === qieTestnet.id) return qieTestnet.name;
  return `chain ${chainId}`;
}

/** Whether an item belongs in a network filter. An item with no network (a
 *  built-in) is available on both, so it stays in every filter. */
export function matchesNetwork(chainId: number | null, filter: NetworkFilter): boolean {
  if (filter === "all" || chainId === null) return true;
  return filter === "mainnet" ? chainId === qieMainnet.id : chainId === qieTestnet.id;
}

/** Joins each network's rows into one list, every row tagged with the network
 *  it was read from. Networks keep the order given (Mainnet first); a network
 *  that has not answered yet, or has no marketplace, adds nothing. */
export function mergeByChain<T extends object>(
  perChain: ReadonlyArray<{ chainId: number; rows: readonly T[] | undefined | null }>,
): Array<T & { chainId: number }> {
  const out: Array<T & { chainId: number }> = [];
  for (const { chainId, rows } of perChain) {
    for (const row of rows ?? []) out.push({ ...row, chainId });
  }
  return out;
}

/** The catalog ids (m-<n>, m-<chain>-<n>) of listings numbered per network,
 *  such as a wallet's purchases on each. */
export function marketIdSet(
  perChain: ReadonlyArray<{ chainId: number; ids: readonly number[] | undefined | null }>,
): Set<string> {
  const out = new Set<string>();
  for (const { chainId, ids } of perChain) {
    for (const id of ids ?? []) out.add(listingId("market", id, chainId));
  }
  return out;
}

/** True when a connected wallet must change network before it can pay for a
 *  listing on `listingChainId`. A disconnected wallet has nothing to switch. */
export function needsNetworkSwitch(
  walletChainId: number | undefined,
  listingChainId: number,
): boolean {
  return walletChainId !== undefined && walletChainId !== listingChainId;
}

/** The label a pay button carries while the wallet is on another network:
 *  "Switch to QIE Mainnet to buy". Clicking it switches, then sends. */
export function switchLabel(listingChainId: number, action: string): string {
  return `Switch to ${networkFullName(listingChainId)} to ${action}`;
}

// --- browse layout ------------------------------------------------------------

export type BrowseLayout = "list" | "grid";
export const BROWSE_LAYOUT_KEY = "devstation-market-layout";

/** The stored layout, or the list when nothing (or nothing valid) is stored. */
export function parseBrowseLayout(raw: string | null | undefined): BrowseLayout {
  return raw === "grid" ? "grid" : "list";
}
