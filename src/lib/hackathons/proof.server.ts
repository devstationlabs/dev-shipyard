// On-chain proof for a hackathon entry, for judges: is the address a contract,
// is its source verified on QIE's explorer, who created it, and has it been
// used. Read from QIE's RPC and explorer with short time limits; anything
// that cannot be read is reported as unknown (null), never guessed.

import { createPublicClient, type Hex } from "viem";
import { chainById } from "@/lib/active-chain";
import { chainConfig, rpcTransport } from "@/lib/chains";
import { fetchExplorer } from "@/lib/api/explorer-fetch";
import { withDeadline } from "@/lib/deadline";

export interface EntryProof {
  chainId: number;
  address: string;
  isContract: boolean | null;
  verified: boolean | null;
  contractName: string | null;
  creator: string | null;
  /** True when the creator is the entrant or one of their team. */
  builtByEntrant: boolean | null;
  transactions: number | null;
  checkedAt: number;
}

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, EntryProof>();

async function explorerJson(
  chainId: number,
  path: string,
): Promise<Record<string, unknown> | null> {
  const base = chainConfig(chainId).explorerUrl.replace(/\/$/, "");
  try {
    const res = await fetchExplorer(`${base}/api/v2/${path}`, {
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function entryProof(
  chainId: number,
  address: string,
  team: string[],
  now = Date.now(),
): Promise<EntryProof> {
  const a = address.toLowerCase();
  const key = `${chainId}:${a}:${team.join(",")}`;
  const hit = cache.get(key);
  if (hit && now - hit.checkedAt < CACHE_MS) return hit;

  const chain = chainById(chainId);
  const code = chain
    ? withDeadline(
        createPublicClient({ chain, transport: rpcTransport(chain) })
          .getCode({ address: a as Hex })
          .then((c) => !!c && c !== "0x")
          .catch(() => null),
        8_000,
        null,
      )
    : Promise.resolve(null);
  const [isContract, info, contract, counters] = await Promise.all([
    code,
    explorerJson(chainId, `addresses/${a}`),
    explorerJson(chainId, `smart-contracts/${a}`),
    explorerJson(chainId, `addresses/${a}/counters`),
  ]);
  const creatorRaw = info?.creator_address_hash;
  const creator = typeof creatorRaw === "string" ? creatorRaw.toLowerCase() : null;
  const txs = Number(counters?.transactions_count);
  const proof: EntryProof = {
    chainId,
    address: a,
    isContract,
    verified: contract ? contract.is_verified === true : null,
    contractName: typeof contract?.name === "string" ? contract.name : null,
    creator,
    builtByEntrant: creator ? team.map((t) => t.toLowerCase()).includes(creator) : null,
    transactions: Number.isFinite(txs) ? txs : null,
    checkedAt: now,
  };
  cache.set(key, proof);
  return proof;
}
