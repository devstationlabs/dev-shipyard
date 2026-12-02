// One reading of a signing request, used both for what the approval screen
// shows and for what the wallet signs.
//
// The approval screen and the signer used to read the request separately: the
// screen showed the first object it found in the parameters while the signer
// took params[1], so a decoy could be shown while a permit was signed. Here the
// parameters are checked against the one shape each method allows, parsed
// once, and handed on in a canonical form. Anything else is refused.

import { isAddress, type Hex } from "viem";
import { TypedShapeError, typedRows } from "./typed-fields";

export class SigningRequestError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

export interface TypedDataPayload {
  types: Record<string, Array<{ name: string; type: string }>>;
  primaryType: string;
  domain: Record<string, unknown>;
  message: Record<string, unknown>;
}

export type CanonicalRequest =
  | { method: "eth_sendTransaction"; params: [Record<string, unknown>] }
  | { method: "personal_sign"; params: [Hex | string, string] }
  | {
      method: "eth_signTypedData_v3" | "eth_signTypedData_v4";
      params: [string, string];
      typed: TypedDataPayload;
    };

const bad = (message: string) => new SigningRequestError(-32602, message);
const wrongSigner = (asked: string, wallet: string) =>
  new SigningRequestError(
    4100,
    `The request asks to sign as ${asked}, but this wallet is ${wallet}.`,
  );

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

function sameAddress(a: string, b: string) {
  return a.toLowerCase() === b.toLowerCase();
}

/** A chain id in any of the forms requests use: number, decimal or hex string. */
export function chainIdOf(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isSafeInteger(raw) ? raw : null;
  if (typeof raw === "bigint") return Number(raw);
  if (typeof raw === "string" && raw.trim()) {
    const s = raw.trim();
    const n = /^0x[0-9a-f]+$/i.test(s) ? Number.parseInt(s, 16) : /^\d+$/.test(s) ? Number(s) : NaN;
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}

function parseTyped(raw: unknown): TypedDataPayload {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      throw bad("The typed data is not valid JSON.");
    }
  }
  if (!isPlainObject(value)) throw bad("The typed data must be an object.");
  const { types, primaryType, domain, message } = value;
  if (!isPlainObject(types) || typeof primaryType !== "string" || !primaryType) {
    throw bad("The typed data has no types or primaryType.");
  }
  if (!isPlainObject(domain)) throw bad("The typed data has no domain.");
  if (!isPlainObject(message)) throw bad("The typed data has no message.");
  if (!(primaryType in types) && primaryType !== "EIP712Domain") {
    throw bad(`The typed data does not define its primary type ${primaryType}.`);
  }
  // The message must be exactly what its types define: keys the signature
  // would ignore are refused, so the screen can show every signed field.
  try {
    typedRows(types as never, primaryType, message);
  } catch (error) {
    if (error instanceof TypedShapeError) throw bad(error.message);
    throw error;
  }
  return value as unknown as TypedDataPayload;
}

/**
 * The request in the one form both the approval screen and the signer use, or
 * a SigningRequestError saying why it cannot be signed.
 *
 *  eth_sendTransaction    [tx]; tx.from, if given, must be the wallet and
 *                         tx.chainId, if given, the network being approved
 *  personal_sign          [message, address?]; the address, if given, must
 *                         be the wallet
 *  eth_signTypedData_v3/4 exactly [address, typedData]; the address must be
 *                         the wallet and domain.chainId, if given, the
 *                         network being approved
 */
export function canonicalSigningRequest(
  method: string,
  params: unknown,
  wallet: string,
  chainId: number,
): CanonicalRequest {
  const p = Array.isArray(params) ? params : null;
  if (!p) throw bad(`${method} needs its parameters as a list.`);

  if (method === "eth_sendTransaction") {
    if (p.length !== 1 || !isPlainObject(p[0]))
      throw bad("eth_sendTransaction takes one transaction.");
    const tx = { ...p[0] };
    if (tx.from !== undefined && tx.from !== null) {
      if (typeof tx.from !== "string" || !sameAddress(tx.from, wallet)) {
        throw wrongSigner(String(tx.from), wallet);
      }
    }
    if (tx.chainId !== undefined && tx.chainId !== null && chainIdOf(tx.chainId) !== chainId) {
      throw new SigningRequestError(
        4901,
        `The transaction is for chain ${String(tx.chainId)}, but the wallet is on chain ${chainId}.`,
      );
    }
    return { method, params: [tx] };
  }

  if (method === "personal_sign") {
    if (p.length < 1 || p.length > 3 || typeof p[0] !== "string") {
      throw bad("personal_sign takes a message and the signing address.");
    }
    const [message, address] = p as [string, unknown];
    if (address !== undefined && address !== null) {
      if (typeof address !== "string" || !isAddress(address))
        throw bad("personal_sign names no valid address.");
      if (!sameAddress(address, wallet)) throw wrongSigner(address, wallet);
    }
    return { method, params: [message, wallet] };
  }

  if (method === "eth_signTypedData_v3" || method === "eth_signTypedData_v4") {
    if (p.length !== 2 || typeof p[0] !== "string" || !isAddress(p[0])) {
      throw bad(`${method} takes exactly [address, typedData].`);
    }
    if (!sameAddress(p[0], wallet)) throw wrongSigner(p[0], wallet);
    const typed = parseTyped(p[1]);
    if (typed.domain.chainId !== undefined && typed.domain.chainId !== null) {
      const domainChain = chainIdOf(typed.domain.chainId);
      if (domainChain !== chainId) {
        throw new SigningRequestError(
          4901,
          `The signature is for chain ${String(typed.domain.chainId)}, but the wallet is on chain ${chainId}.`,
        );
      }
    }
    return { method, params: [wallet, JSON.stringify(typed)], typed };
  }

  throw new SigningRequestError(4200, `${method} is not supported by DevStation Wallet.`);
}
