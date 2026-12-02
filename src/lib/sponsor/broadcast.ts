// Sending a paid transaction and knowing whether it went out.
//
// viem's sendTransaction throws the same way whether the node refused the
// transaction or the connection dropped after the node took it, so a caller
// that gives its budget back on any error can pay twice. Here the transaction
// is signed first, so its hash is known before anything is sent; after a
// failed send the hash is looked up, and the send only counts as "not sent"
// when the node answered with a refusal. Anything else is "unknown": the
// caller keeps the money reserved and waits for the receipt.

import { keccak256, type Hex } from "viem";

export type Broadcast =
  | { status: "sent"; hash: Hex }
  | { status: "not_sent"; error: unknown }
  | { status: "unknown"; hash: Hex; error: unknown };

// Errors that mean the node answered and refused this transaction (viem's
// names for the JSON-RPC errors a node returns).
const REFUSALS = new Set([
  "RpcRequestError",
  "InvalidInputRpcError",
  "TransactionRejectedRpcError",
  "UserRejectedRequestError",
  "InsufficientFundsError",
  "NonceTooLowError",
  "NonceTooHighError",
  "NonceMaxValueError",
  "IntrinsicGasTooLowError",
  "IntrinsicGasTooHighError",
  "FeeCapTooLowError",
  "FeeCapTooHighError",
  "TipAboveFeeCapError",
  "TransactionTypeNotSupportedError",
  "ExecutionRevertedError",
]);
// Errors that say nothing about whether the node took it.
const UNKNOWN = new Set(["HttpRequestError", "TimeoutError", "WebSocketRequestError"]);

function chain(err: unknown): Array<{ name?: string; code?: unknown; message?: string }> {
  const out: Array<{ name?: string; code?: unknown; message?: string }> = [];
  let e: unknown = err;
  for (let i = 0; e && typeof e === "object" && i < 10; i++) {
    out.push(e as { name?: string; code?: unknown; message?: string });
    e = (e as { cause?: unknown }).cause;
  }
  return out;
}

/** The node already has this exact transaction: it was sent. */
export function alreadyKnown(err: unknown): boolean {
  return chain(err).some((e) =>
    /already known|known transaction|already imported|already in (the )?(tx)?pool/i.test(
      String(e.message ?? ""),
    ),
  );
}

/** The node answered and refused the transaction: it was not sent. A timeout
 *  or a dropped connection is not a refusal. */
export function nodeRefused(err: unknown): boolean {
  const links = chain(err);
  if (links.some((e) => UNKNOWN.has(String(e.name)))) return false;
  return links.some(
    (e) =>
      REFUSALS.has(String(e.name)) ||
      (typeof e.code === "number" && (e.code <= -32000 || e.code === 4001)),
  );
}

export async function broadcast(deps: {
  /** Prepare and sign the transaction; nothing is sent yet. */
  sign: () => Promise<Hex>;
  sendRaw: (serialized: Hex) => Promise<unknown>;
  /** Whether the node knows a transaction with this hash. */
  seen: (hash: Hex) => Promise<boolean>;
}): Promise<Broadcast> {
  let serialized: Hex;
  try {
    serialized = await deps.sign();
  } catch (error) {
    return { status: "not_sent", error };
  }
  const hash = keccak256(serialized);
  try {
    await deps.sendRaw(serialized);
    return { status: "sent", hash };
  } catch (error) {
    if (alreadyKnown(error)) return { status: "sent", hash };
    if (await deps.seen(hash).catch(() => false)) return { status: "sent", hash };
    if (nodeRefused(error)) return { status: "not_sent", error };
    return { status: "unknown", hash, error };
  }
}
