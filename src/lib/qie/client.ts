// Assembling a wallet's QIE identity from the sources that actually carry it.
//
// Two places, because neither has the whole answer:
//   • the QIE ID contract: how many names the wallet holds and which tokens,
//                          which is the proof of ownership
//   • the explorer       : the registration that minted each token, whose
//                          calldata carries the label, and the wallet's first
//                          activity for its age
//
// Everything degrades: a failed explorer call costs the labels but not the
// count, and a wallet with no names is a real answer rather than an error.

import {
  decodeRegistrationStrings,
  labelsFromStrings,
  matchNamesToTokens,
  registrationIsFree,
  type QieIdentity,
  type ResolvedName,
} from "./identity";

/** Names indexed per wallet. The count from balanceOf remains exact
 *  regardless, so a wallet holding more than this shows an accurate total with
 *  a subset of labels. */
export const MAX_NAMES_INDEXED = 24;

export interface IdentitySources {
  /** balanceOf: the authoritative count. */
  nameCount: () => Promise<number>;
  /** tokenOfOwnerByIndex for index 0..count-1: the tokens the wallet owns now. */
  tokenIds: (count: number) => Promise<string[]>;
  /** The transaction that minted a token. */
  mintTx: (tokenId: string) => Promise<string | null>;
  /** Every QIE ID token a transaction minted, in mint order. */
  mintedIn: (txHash: string) => Promise<string[]>;
  /** Raw calldata of a registration transaction. */
  txInput: (txHash: string) => Promise<string | null>;
  /** The wallet a token was originally minted to, or null when that cannot
   *  be found. Optional: without it every owned name counts as the wallet's
   *  own. */
  mintedTo?: (tokenId: string) => Promise<string | null>;
  /** Whether the address is a contract. Optional: without it, assumed not. */
  isContract?: () => Promise<boolean>;
  /** Timestamp of the wallet's first activity, ms. */
  firstSeenAt: () => Promise<number | null>;
}

/**
 * Resolve the `.qie` names a wallet holds.
 *
 * Starts from the contract's own list of the wallet's tokens, so every name
 * returned is owned right now: that is the proof, and it covers names received
 * by transfer as well as names the wallet registered itself. Labels come from
 * the registration that minted each token.
 */
export async function resolveNames(
  count: number,
  sources: IdentitySources,
): Promise<ResolvedName[]> {
  return (await resolveOwnedNames(count, sources)).names;
}

export interface OwnedNames {
  /** Names somebody chose first, then free names QIE handed out (marked
   *  `free`), each group in the contract's order. */
  names: ResolvedName[];
  /** How many of those are free names. */
  freeTokens: number;
}

/** Labels for a set of owned tokens, from the registrations that minted them. */
async function labelTokens(
  owned: string[],
  sources: IdentitySources,
  owner: string,
): Promise<Map<string, ResolvedName>> {
  const ownedSet = new Set(owned);
  // Waves of parallel requests rather than a serial chain: a wallet with a
  // dozen names would otherwise wait on dozens of round-trips one after another.
  const [mints, recipients] = await Promise.all([
    Promise.all(owned.map((id) => sources.mintTx(id).catch(() => null))),
    Promise.all(
      owned.map((id) =>
        // undefined: no way to check (trusted, as before); null: could not
        // be found or checked (unverified).
        sources.mintedTo && owner
          ? sources.mintedTo(id).catch(() => null)
          : Promise.resolve(undefined),
      ),
    ),
  ]);
  const firstOwner = new Map(owned.map((id, i) => [id, recipients[i]]));
  const txs = [...new Set(mints.filter((tx): tx is string => !!tx))];

  const registrations = await Promise.all(
    txs.map(async (txHash) => {
      const [input, minted] = await Promise.all([
        sources.txInput(txHash).catch(() => null),
        sources.mintedIn(txHash).catch(() => [] as string[]),
      ]);
      return { txHash, input, minted };
    }),
  );

  const byToken = new Map<string, ResolvedName>();
  for (const { txHash, input, minted } of registrations) {
    if (!input || minted.length === 0) continue;
    const free = registrationIsFree(input) === true;
    const labels = labelsFromStrings(decodeRegistrationStrings(input));
    // Matched against everything the registration minted, not just this
    // wallet's tokens: a registration can mint names to several wallets, and
    // position only lines up against the full list.
    for (const name of matchNamesToTokens(labels, minted, txHash)) {
      if (!ownedSet.has(name.tokenId)) continue;
      const to = firstOwner.get(name.tokenId);
      // Anyone can send a name to anyone, so a name that arrived by transfer
      // (or whose first owner could not be checked) is listed but never used
      // to present the wallet: otherwise "uniswap-router.qie" sent to a scam
      // address would make it look like the real thing.
      const unverified = to === null;
      const received = !!to && to.toLowerCase() !== owner.toLowerCase();
      byToken.set(name.tokenId, {
        ...name,
        ...(free ? { free } : {}),
        ...(received ? { received } : {}),
        ...(unverified ? { unverified } : {}),
      });
    }
  }
  return byToken;
}

/** Names the wallet chose, then free names QIE gave it, then names it was
 *  sent; each group in the contract's order. */
function ordered(owned: string[], byToken: Map<string, ResolvedName>): ResolvedName[] {
  const names = owned.map((id) => byToken.get(id)).filter((n): n is ResolvedName => !!n);
  const own = names.filter(canPresent);
  return [
    ...own.filter((n) => !n.free),
    ...own.filter((n) => n.free),
    ...names.filter((n) => !canPresent(n)),
  ];
}

/** A name that may stand for the wallet: minted to it, not sent to it. */
export function canPresent(name: ResolvedName): boolean {
  return !name.received && !name.unverified;
}

/** resolveNames, and how many of the names are free ones QIE handed out. */
export async function resolveOwnedNames(
  count: number,
  sources: IdentitySources,
  owner = "",
): Promise<OwnedNames> {
  if (count <= 0) return { names: [], freeTokens: 0 };
  const owned = await sources.tokenIds(Math.min(count, MAX_NAMES_INDEXED)).catch(() => []);
  if (owned.length === 0) return { names: [], freeTokens: 0 };
  const names = ordered(owned, await labelTokens(owned, sources, owner));
  return { names, freeTokens: names.filter((n) => n.free).length };
}

/** Tokens labelled per round when only the first usable name is wanted. */
const PRIMARY_BATCH = 4;

/**
 * The one name to show for a wallet wherever it appears: its first chosen
 * name, or failing that its first free one, and only ever a name minted to
 * this wallet (see canPresent). Contracts get none. Labels tokens a few at a
 * time and stops at the first chosen name, so a wallet with sixty names costs
 * a few explorer calls rather than sixty.
 */
export async function resolvePrimaryName(
  sources: IdentitySources,
  owner = "",
): Promise<ResolvedName | null> {
  const count = await sources.nameCount().catch(() => 0);
  if (count <= 0) return null;
  if (sources.isContract && (await sources.isContract().catch(() => true))) return null;
  const owned = await sources.tokenIds(Math.min(count, MAX_NAMES_INDEXED)).catch(() => []);
  let fallback: ResolvedName | null = null;
  for (let i = 0; i < owned.length; i += PRIMARY_BATCH) {
    const batch = owned.slice(i, i + PRIMARY_BATCH);
    const names = ordered(batch, await labelTokens(batch, sources, owner)).filter(canPresent);
    const chosen = names.find((n) => !n.free);
    if (chosen) return chosen;
    fallback ??= names[0] ?? null;
  }
  return fallback;
}

/** Everything DevStation can say about a wallet, from real sources only. */
export async function loadIdentity(
  address: string,
  sources: IdentitySources,
): Promise<QieIdentity> {
  const [nameCount, firstSeenAt] = await Promise.all([
    sources.nameCount().catch(() => 0),
    sources.firstSeenAt().catch(() => null),
  ]);
  const { names, freeTokens } = await resolveOwnedNames(nameCount, sources, address).catch(
    (): OwnedNames => ({ names: [], freeTokens: 0 }),
  );

  return {
    address,
    names,
    nameCount: Math.max(0, nameCount),
    freeCount: freeTokens,
    firstSeenAt,
    walletAgeMs: firstSeenAt === null ? null : Math.max(0, Date.now() - firstSeenAt),
  };
}
