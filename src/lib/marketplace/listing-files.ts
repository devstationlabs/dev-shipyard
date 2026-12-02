// Locked marketplace files: stored by DevStation, released only to wallets
// that paid.
//
// DevStationMarketplace is the source of truth for who may download what. This
// module never decides access itself: it asks the chain. An upload is accepted
// only from the listing's on-chain creator, and only when the files hash to the
// listing's on-chain `contentHash`, so nobody can swap in different files
// behind a listing people have paid for. A download is served only when
// `hasAccess(id, wallet)` is true, and the wallet comes from DevStation's
// server, which verified it with a signature before calling this.
//
// Where the bytes live is not this module's business: the console keeps them
// in Netlify Blobs (or on disk off Netlify), the runner on its own disk. Both
// pass a ListingStore. Nothing here imports Node, so either can use it.

import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  ExecutionRevertedError,
  RpcRequestError,
} from "viem";
import { bundleHash, bundleProblem, type Bundle } from "./bundle";
import { devStationMarketplaceAbi } from "../abis/devStationMarketplace";
import { isContractConfigured, marketplaceAddress } from "../contracts";
import { rpcTransport, SUPPORTED_CHAINS } from "../chains";
import { withDeadline } from "../deadline";

export interface ListingFacts {
  creator: string;
  contentHash: string;
  hidden: boolean;
}

/** What this module needs from the chain. Injected so tests run without RPC. */
export interface ListingChain {
  /** The listing as recorded on chain; null when it does not exist. Throws
   *  when the chain could not be asked, which is a different answer. */
  facts(chainId: number, id: number): Promise<ListingFacts | null>;
  hasAccess(chainId: number, id: number, wallet: string): Promise<boolean>;
  /** Whether `wallet` bought listing `id`. The deployed contract's
   *  `hasAccess` answers false for everyone but the creator once a listing is
   *  hidden by moderation, even for buyers who already paid; their purchase
   *  record survives, so this restores what they paid for. */
  purchased?(chainId: number, id: number, wallet: string): Promise<boolean>;
}

/** How long one chain read may take before the download is answered with
 *  "try again": well inside Netlify's 30 s function limit. */
export const CHAIN_READ_TIMEOUT_MS = 12_000;

/** Somewhere to keep a listing's files, keyed by a path-safe string. */
export interface ListingStore {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}

export interface ListingResult {
  status: number;
  body: Record<string, unknown>;
}

const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;

function fail(status: number, reason: string, message: string): ListingResult {
  return { status, body: { ok: false, reason, message } };
}

function validIds(chainId: number, id: number): boolean {
  return (
    Number.isInteger(chainId) && chainId > 0 && chainId < 2 ** 32 && Number.isInteger(id) && id >= 0
  );
}

/** "1990/12/0xabc….json". Every segment is an integer or a 32-byte hex hash,
 *  checked before it gets here, so a key can never climb out of its folder. */
export function listingKey(chainId: number, id: number, hash: string): string {
  return `${chainId}/${id}/${hash.toLowerCase()}.json`;
}

async function factsOrFail(
  chain: ListingChain,
  chainId: number,
  id: number,
): Promise<ListingFacts | ListingResult> {
  try {
    const facts = await chain.facts(chainId, id);
    return facts ?? fail(404, "no_listing", "There is no such listing on this network.");
  } catch {
    return fail(
      503,
      "chain_unreachable",
      "The QIE network could not be reached to check this listing. Try again in a minute.",
    );
  }
}

function isResult(x: ListingFacts | ListingResult): x is ListingResult {
  return "status" in x && "body" in x;
}

export async function storeListingFiles(input: {
  chain: ListingChain;
  store: ListingStore;
  chainId: number;
  id: number;
  owner: string;
  files: unknown;
}): Promise<ListingResult> {
  const { chain, store, chainId, id, owner } = input;
  if (!validIds(chainId, id)) return fail(400, "invalid", "Unknown listing.");
  if (!ADDRESS.test(owner)) return fail(400, "no_wallet", "A wallet address is required.");
  const problem = bundleProblem(input.files);
  if (problem) return fail(400, "invalid_files", problem);

  const facts = await factsOrFail(chain, chainId, id);
  if (isResult(facts)) return facts;
  if (facts.creator.toLowerCase() !== owner.toLowerCase()) {
    return fail(403, "not_creator", "Only the listing's creator can upload its files.");
  }
  const files = input.files as Bundle;
  const hash = await bundleHash(files);
  if (!HASH.test(facts.contentHash) || hash.toLowerCase() !== facts.contentHash.toLowerCase()) {
    return fail(
      409,
      "hash_mismatch",
      "These files do not match the content hash recorded for the listing.",
    );
  }
  try {
    await store.write(listingKey(chainId, id, hash), JSON.stringify(files));
  } catch {
    return fail(503, "storage_failed", "The files could not be saved. Try the upload again.");
  }
  return { status: 200, body: { ok: true, contentHash: hash } };
}

export async function readListingFiles(input: {
  chain: ListingChain;
  store: ListingStore;
  chainId: number;
  id: number;
  wallet: string;
}): Promise<ListingResult> {
  const { chain, store, chainId, id, wallet } = input;
  if (!validIds(chainId, id)) return fail(400, "invalid", "Unknown listing.");
  if (!ADDRESS.test(wallet)) return fail(401, "no_wallet", "Connect a wallet to download.");

  const facts = await factsOrFail(chain, chainId, id);
  if (isResult(facts)) return facts;
  let access: boolean;
  try {
    access = await chain.hasAccess(chainId, id, wallet);
    // A hidden listing still belongs to whoever paid for it: moderation hides
    // it from the catalogue, it does not take back a purchase.
    if (!access && facts.hidden && chain.purchased) {
      access = await chain.purchased(chainId, id, wallet);
    }
  } catch {
    return fail(
      503,
      "chain_unreachable",
      "The QIE network could not be reached to check your access. Try again in a minute.",
    );
  }
  if (!access) return fail(403, "no_access", "Buy this listing to download its files.");
  if (!HASH.test(facts.contentHash)) return fail(404, "no_files", "This listing has no files.");

  let raw: string | null;
  try {
    raw = await store.read(listingKey(chainId, id, facts.contentHash));
  } catch {
    return fail(503, "storage_failed", "The files could not be read right now. Try again.");
  }
  if (raw === null) {
    return fail(
      404,
      "not_uploaded",
      "The creator has not uploaded the files for this listing yet.",
    );
  }
  let files: Bundle;
  try {
    files = JSON.parse(raw) as Bundle;
  } catch {
    return fail(500, "corrupt", "The stored files could not be read.");
  }
  return { status: 200, body: { ok: true, contentHash: facts.contentHash, files } };
}

/** Whether a failed read was the contract itself reverting (getListing's
 *  "No such listing") rather than an RPC that could not be reached. viem wraps
 *  BOTH in ContractFunctionExecutionError, so the wrapper's name says nothing:
 *  only a ContractFunctionRevertedError somewhere in the cause chain means the
 *  node answered and the contract said no. */
export function isContractRevert(err: unknown): boolean {
  if (!(err instanceof BaseError)) return false;
  return !!err.walk(
    (e) =>
      e instanceof ContractFunctionRevertedError ||
      e instanceof ExecutionRevertedError ||
      // The node answered, and what it said was a revert, in a shape viem
      // did not map (e.g. -32000 "execution reverted: No such listing").
      (e instanceof RpcRequestError && /revert/i.test(`${e.details} ${e.shortMessage}`)),
  );
}

/** Rejects once `ms` have passed, so a hung RPC answers "unreachable" (503,
 *  try again) instead of holding the function past its limit. */
function bounded<T>(work: Promise<T>, ms = CHAIN_READ_TIMEOUT_MS): Promise<T> {
  return withDeadline(work, ms, TIMED_OUT).then((v) => {
    if (v === TIMED_OUT) throw new Error("The QIE network did not answer in time.");
    return v as T;
  });
}
const TIMED_OUT = Symbol("timed-out");

/** Reads DevStationMarketplace over each chain's public RPC. */
export function rpcListingChain(): ListingChain {
  const clients = new Map<number, ReturnType<typeof createPublicClient>>();
  const clientFor = (chainId: number) => {
    const chain = SUPPORTED_CHAINS.find((c) => c.id === chainId);
    if (!chain) return null;
    let client = clients.get(chainId);
    if (!client) {
      // rpcTransport: 10 s per node and no retries, so a dead node is passed
      // over quickly instead of viem's default 10 s × 3 attempts each.
      client = createPublicClient({ chain, transport: rpcTransport(chain) });
      clients.set(chainId, client);
    }
    return client;
  };
  const addressFor = (chainId: number) => {
    const address = marketplaceAddress(chainId);
    return isContractConfigured(address) ? address : null;
  };

  return {
    async facts(chainId, id) {
      const client = clientFor(chainId);
      const address = addressFor(chainId);
      if (!client || !address) return null;
      try {
        const listing = (await bounded(
          client.readContract({
            address,
            abi: devStationMarketplaceAbi,
            functionName: "getListing",
            args: [BigInt(id)],
          }),
        )) as { creator: string; contentHash: string; hidden: boolean };
        return {
          creator: listing.creator,
          contentHash: listing.contentHash,
          hidden: listing.hidden,
        };
      } catch (err) {
        if (isContractRevert(err)) return null;
        throw err;
      }
    },
    async hasAccess(chainId, id, wallet) {
      const client = clientFor(chainId);
      const address = addressFor(chainId);
      if (!client || !address) return false;
      return (await bounded(
        client.readContract({
          address,
          abi: devStationMarketplaceAbi,
          functionName: "hasAccess",
          args: [BigInt(id), wallet as `0x${string}`],
        }),
      )) as boolean;
    },
    async purchased(chainId, id, wallet) {
      const client = clientFor(chainId);
      const address = addressFor(chainId);
      if (!client || !address) return false;
      const ids = (await bounded(
        client.readContract({
          address,
          abi: devStationMarketplaceAbi,
          functionName: "purchasesOf",
          args: [wallet as `0x${string}`],
        }),
      )) as readonly bigint[];
      return ids.some((p) => p === BigInt(id));
    },
  };
}

let shared: ListingChain | null = null;

/** The chain the console reads listings from: one set of RPC clients for the
 *  process. Tests swap in a fake with setListingChain. */
export function listingChain(): ListingChain {
  return (shared ??= rpcListingChain());
}

export function setListingChain(chain: ListingChain | null): void {
  shared = chain;
}
