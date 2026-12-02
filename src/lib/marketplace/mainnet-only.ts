// Testnet copies of templates sold on QIE Mainnet.
//
// The same files can be listed on both networks. Test QIE is free, so a
// testnet listing whose files hash to a paid Mainnet listing's would hand out
// the Mainnet template for nothing. The two such listings (testnet #1
// Stablecoin Invoices and #2 TokenVesting) duplicate Mainnet #1 and #2.
//
// Rule: a listing on any network but Mainnet is "Mainnet only" when an
// active, visible, paid Mainnet listing has the same content hash. Any Mainnet
// price outprices a testnet one, because test tokens are worth nothing, so
// the prices themselves are not compared (they are not even in the same
// currency: Mainnet #1 is 5 QUSDC, testnet #1 is 5 test QIE).
//
// The console then refuses to store or serve that listing's files, unless the
// wallet has access to the Mainnet listing (its buyers and its creator), and
// the marketplace marks it "Mainnet only". Taking the testnet listings down
// for good is an owner action: see docs/OWNER_ACTIONS.md.

import { qieMainnet } from "../chains";

export interface ListingHashInfo {
  id: number;
  contentHash: string;
  price: bigint;
  active: boolean;
  hidden: boolean;
}

const HASH = /^0x[0-9a-fA-F]{64}$/;
const ZERO_HASH = `0x${"0".repeat(64)}`;

export const SOLD_ON_MAINNET =
  "This template is sold on QIE Mainnet. Buy it there to get its files: the testnet listing does not unlock them.";

function usableHash(hash: string): boolean {
  return HASH.test(hash) && hash !== ZERO_HASH;
}

/** content hash (lower case) -> the paid, active, visible Mainnet listings
 *  with those files. */
export function paidMainnetIndex(mainnet: readonly ListingHashInfo[]): Map<string, number[]> {
  const index = new Map<string, number[]>();
  for (const l of mainnet) {
    if (!l.active || l.hidden || l.price <= 0n || !usableHash(l.contentHash)) continue;
    const key = l.contentHash.toLowerCase();
    index.set(key, [...(index.get(key) ?? []), l.id]);
  }
  return index;
}

/** The Mainnet listings a listing on `chainId` duplicates; empty when it is a
 *  Mainnet listing itself or its files are its own. */
export function mainnetListingsFor(
  chainId: number,
  contentHash: string,
  index: ReadonlyMap<string, number[]>,
): number[] {
  if (chainId === qieMainnet.id || !usableHash(contentHash)) return [];
  return index.get(contentHash.toLowerCase()) ?? [];
}

/** Of a network's listings, those that are Mainnet only, each with the
 *  Mainnet listing that sells its files. */
export function mainnetCopies(
  chainId: number,
  listings: readonly ListingHashInfo[],
  index: ReadonlyMap<string, number[]>,
): { id: number; mainnetId: number }[] {
  return listings.flatMap((l) => {
    const [mainnetId] = mainnetListingsFor(chainId, l.contentHash, index);
    return mainnetId === undefined ? [] : [{ id: l.id, mainnetId }];
  });
}
