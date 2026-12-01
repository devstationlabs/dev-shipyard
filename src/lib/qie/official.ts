// The one .qie name to show for a wallet, the way QIE documents it
// (docs.qie.digital, QIE ID > Names > On-chain resolution):
//
//   1. the default name the owner chose      0x76ec…171E  resolve(address)
//   2. else the free name the wallet holds   0x1D69…f62e  userDomain(address)
//   3. shown only if it resolves FORWARD to the same wallet through a record
//      store: the wallet store 0x8777…5018 (free IDs) or the paid store
//      0xCFBc…C6ED (bought on id.qie.digital), resolveCurrency(name, "qie")
//      first, resolveMetadata(name, "evm") as the fallback.
//
// The two reverse contracts are not verified on the explorer yet, which is
// why step 3 is not optional: their answer is a candidate, the record store
// is the proof. QIE ID exists on mainnet only.
//
// Pure: the chain is passed in as OfficialSources, so this is unit-tested
// without the network (names.server.ts supplies the real one).

import { encodePacked, keccak256 } from "viem";
import type { ResolvedName } from "./identity";

export const QIE_DEFAULT_NAME = "0x76ec8ed377cC0d36D1B48027ac7892Ec6799171E" as const;
export const QIE_WALLET_REGISTRY = "0x1D69d75AD7b77b91C3760F84faC52E651710f62e" as const;
/** Record stores, in the order QIE says to try them. Always the proxies:
 *  the implementations hold no state and revert. */
export const QIE_RECORD_STORES = [
  { address: "0x8777d01d509D0eA71FB38F88F79867da558d5018", paid: false }, // free IDs
  { address: "0xCFBcBCA93c607590b211c81C7DBcdbd7eD6CC6ED", paid: true }, // paid IDs
] as const;

export const reverseAbi = [
  {
    type: "function",
    name: "resolve",
    stateMutability: "view",
    inputs: [{ name: "owner_", type: "address" }],
    outputs: [{ type: "string" }],
  },
  {
    type: "function",
    name: "userDomain",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [{ type: "string" }],
  },
] as const;

export const recordStoreAbi = [
  {
    type: "function",
    name: "resolveCurrency",
    stateMutability: "view",
    inputs: [
      { name: "domain_", type: "string" },
      { name: "currency_", type: "string" },
    ],
    outputs: [{ type: "address" }],
  },
  {
    type: "function",
    name: "resolveMetadata",
    stateMutability: "view",
    inputs: [
      { name: "domain_", type: "string" },
      { name: "key_", type: "string" },
    ],
    outputs: [{ type: "string" }],
  },
] as const;

export interface OfficialSources {
  /** The owner's chosen default name, "" when none. */
  defaultName: (owner: string) => Promise<string>;
  /** The free name the wallet holds, "" when none. */
  freeName: (owner: string) => Promise<string>;
  /** Where a name points, and which store holds it; null when no store
   *  resolves it (including an expired free ID, which reverts). Throws when
   *  the chain could not be asked, so an outage is never read as "no name". */
  forward: (name: string) => Promise<{ address: string; paid: boolean } | null>;
}

/** Dots, whitespace, control characters and bidi/zero-width marks: none
 *  belong in a label shown as a wallet's name. */
// eslint-disable-next-line no-control-regex
const BAD_LABEL = /[.\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e]/;

/** A name worth checking: "label.qie", printable, a sane length. Anything
 *  else from an unverified contract is ignored rather than displayed. */
export function plausibleName(name: string): boolean {
  if (name.length < 5 || name.length > 68 || !name.endsWith(".qie")) return false;
  const label = name.slice(0, -4);
  return label.length > 0 && !BAD_LABEL.test(label);
}

/** The name's token id as QIE ID derives it: keccak256("qie" ++ label). */
export function nameTokenId(label: string): string {
  return BigInt(keccak256(encodePacked(["string", "string"], ["qie", label]))).toString();
}

/**
 * The wallet's .qie name, or null when it has none that resolves back to it.
 * Throws when the chain could not be asked (callers keep that out of caches).
 */
export async function officialPrimaryName(
  sources: OfficialSources,
  owner: string,
): Promise<ResolvedName | null> {
  const me = owner.toLowerCase();
  const [chosen, free] = await Promise.all([sources.defaultName(owner), sources.freeName(owner)]);
  const candidates = [...new Set([chosen, free].map((n) => n.trim()).filter(plausibleName))];
  for (const full of candidates) {
    const target = await sources.forward(full);
    if (!target || target.address.toLowerCase() !== me) continue;
    const label = full.slice(0, -4);
    return {
      label,
      tld: "qie",
      full,
      tokenId: nameTokenId(label),
      txHash: "",
      confidence: "exact",
      ...(target.paid ? {} : { free: true }),
    };
  }
  return null;
}
