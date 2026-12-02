// What a wallet request does, in parts a person can check.
//
// The built-in wallet used to show the browser's own confirm() box: grey,
// unstyled, headed "console.devstation.online says", the same box a phishing
// page can open. This turns the raw request into the facts an approval screen
// shows (network, what is being done, to whom, how much) and flags the
// requests that hand over spending power. Pure: no network, no React, so it is
// unit-tested directly; the dialog adds what needs the network (gas, fees,
// contract names, verification).

import {
  decodeFunctionData,
  erc20Abi,
  erc721Abi,
  formatEther,
  hexToString,
  isHex,
  maxUint256,
  type Abi,
  type Hex,
} from "viem";
import { devStationMarketplaceAbi } from "@/lib/abis/devStationMarketplace";
import { projectRegistryAbi } from "@/lib/abis/projectRegistry";
import { contractLabelRegistryAbi } from "@/lib/abis/contractLabelRegistry";
import { templateRegistryAbi } from "@/lib/abis/templateRegistry";
import { SUPPORTED_CHAINS } from "@/lib/chains";
import { typedIsRisky, typedRows } from "./typed-fields";

export type RequestKind =
  | "deploy"
  | "call"
  | "transfer"
  | "message"
  | "typed-data"
  /** Not a signature: a request to move the wallet to another network,
   *  shown before it happens (see askNetworkSwitch). */
  | "switch-network";

export interface DecodedCall {
  name: string;
  args: Array<{ name: string; value: string }>;
}

/** A request that gives someone the right to move this wallet's tokens. */
export interface SpendingGrant {
  standard: "token" | "nft-collection";
  spender: string;
  /** Raw amount, or "unlimited". Absent for NFT collections. */
  amount?: string;
  /** setApprovalForAll(…, false) revokes rather than grants. */
  revoke?: boolean;
}

export interface ApprovalDetails {
  kind: RequestKind;
  network: {
    chainId: number;
    name: string;
    testnet: boolean;
    symbol: string;
    /** False for a chain DevStation does not run on: an external wallet can
     *  be on any network, and nothing about it should read as QIE. */
    supported: boolean;
  };
  /** switch-network: the network the wallet is on now (`network` is where it
   *  is asked to go). */
  switchFrom?: ApprovalDetails["network"];
  /** Contract or wallet the transaction goes to; absent for a deploy. */
  to?: string;
  /** Native token sent, as an exact decimal string, and in wei. */
  value?: { text: string; wei: string };
  /** Bytes of calldata or contract code. */
  dataBytes: number;
  /** The function being called, when DevStation knows its ABI. */
  call?: DecodedCall;
  /** Four-byte selector, when the function is not known. */
  selector?: string;
  grant?: SpendingGrant;
  /** Gas and fee limits the request itself sets, in wei. */
  gas?: string;
  maxFeePerGas?: string;
  /** personal_sign: the message, decoded when it is readable text. */
  message?: { text: string; readable: boolean };
  /** Typed data: who asks, and the fields that decide what is given away. */
  typed?: {
    app?: string;
    contract?: string;
    chainId?: string;
    primaryType?: string;
    fields: Array<{ name: string; value: string }>;
    /** The typed data could not be read: nothing can be checked. */
    unreadable?: boolean;
    /** Can hand over tokens, orders or execution rights. */
    risky?: boolean;
    version?: string;
    salt?: string;
  };
}

export const SIGNING_METHODS = new Set([
  "eth_sendTransaction",
  "personal_sign",
  "eth_signTypedData_v4",
  "eth_signTypedData_v3",
]);

const KNOWN_ABIS: Abi[] = [
  erc20Abi as Abi,
  erc721Abi as Abi,
  devStationMarketplaceAbi as Abi,
  projectRegistryAbi as Abi,
  contractLabelRegistryAbi as Abi,
  templateRegistryAbi as Abi,
];

/** ABI entries a plugin sent a transaction with (see PluginFrame), so the
 *  review screen can decode its call. Safe to trust for decoding: a
 *  function's selector is the hash of its name and parameter types, so a
 *  fragment cannot show a name other than the function the call runs. */
const EXTRA_ABIS: Abi[] = [];
const extraKeys = new Set<string>();
export function registerKnownAbi(abi: Abi) {
  const key = JSON.stringify(abi);
  if (extraKeys.has(key) || EXTRA_ABIS.length >= 200) return;
  extraKeys.add(key);
  EXTRA_ABIS.push(abi);
}

function big(v: unknown): bigint | null {
  try {
    return v === undefined || v === null || v === "" ? null : BigInt(v as string);
  } catch {
    return null;
  }
}

function show(v: unknown): string {
  // The "infinite approval" value is a 78-digit number nobody can read.
  if (typeof v === "bigint") return v >= maxUint256 / 2n ? "unlimited" : v.toString();
  if (Array.isArray(v)) return `[${v.map(show).join(", ")}]`;
  if (typeof v === "string") return v.length > 200 ? `${v.slice(0, 200)}…` : v;
  return String(v);
}

/** The function a calldata calls, if one of DevStation's ABIs knows it. */
export function decodeCall(data: Hex): DecodedCall | null {
  for (const abi of [...KNOWN_ABIS, ...EXTRA_ABIS]) {
    try {
      const { functionName, args } = decodeFunctionData({ abi, data });
      const fn = abi.find(
        (x) =>
          x.type === "function" &&
          x.name === functionName &&
          x.inputs.length === (args?.length ?? 0),
      ) as { inputs: readonly { name?: string }[] } | undefined;
      return {
        name: functionName,
        args: (args ?? []).map((value, i) => ({
          name: fn?.inputs[i]?.name || `arg${i}`,
          value: show(value),
        })),
      };
    } catch {
      /* not this ABI */
    }
  }
  return null;
}

/** approve / increaseAllowance / setApprovalForAll, read from the selector so
 *  an unknown contract cannot hide one behind a missing ABI. */
export function spendingGrant(data: Hex): SpendingGrant | null {
  const sel = data.slice(0, 10).toLowerCase();
  const word = (i: number) => data.slice(10 + i * 64, 10 + (i + 1) * 64);
  if (data.length < 10 + 128) return null;
  const spender = `0x${word(0).slice(24)}`;
  const amount = big(`0x${word(1)}`);
  // approve(address,uint256) and increaseAllowance(address,uint256)
  if (sel === "0x095ea7b3" || sel === "0x39509351") {
    if (amount === null) return null;
    return {
      standard: "token",
      spender,
      amount: amount >= maxUint256 / 2n ? "unlimited" : amount.toString(),
    };
  }
  // setApprovalForAll(address,bool)
  if (sel === "0xa22cb465") {
    return { standard: "nft-collection", spender, revoke: amount === 0n };
  }
  return null;
}

export function networkOf(chainId: number): ApprovalDetails["network"] {
  const chain = SUPPORTED_CHAINS.find((c) => c.id === chainId);
  return {
    chainId,
    name:
      chain?.name ?? (chainId > 0 ? `Unsupported network (chain ${chainId})` : "Unknown network"),
    testnet: !!chain?.testnet,
    symbol: chain?.nativeCurrency.symbol ?? "native token",
    supported: !!chain,
  };
}

/** Typed-data fields that decide what a signature gives away. */
const TYPED_KEYS = [
  "spender",
  "operator",
  "to",
  "recipient",
  "value",
  "amount",
  "deadline",
  "expiry",
  "nonce",
  "owner",
];

/** The approval screen's facts for a request, or null when it does not sign. */
export function approvalDetails(
  method: string,
  params: unknown,
  chainId: number,
): ApprovalDetails | null {
  if (!SIGNING_METHODS.has(method)) return null;
  const network = networkOf(chainId);
  const p = (Array.isArray(params) ? params : []) as unknown[];

  if (method === "eth_sendTransaction") {
    const tx = (p[0] ?? {}) as {
      to?: string | null;
      value?: Hex | bigint;
      data?: Hex;
      input?: Hex;
      gas?: Hex | bigint;
      gasPrice?: Hex | bigint;
      maxFeePerGas?: Hex | bigint;
    };
    const data = (tx.data ?? tx.input ?? "0x") as Hex;
    const wei = big(tx.value) ?? 0n;
    const dataBytes = data && data !== "0x" ? (data.length - 2) / 2 : 0;
    const out: ApprovalDetails = {
      kind: !tx.to ? "deploy" : dataBytes === 0 ? "transfer" : "call",
      network,
      to: tx.to ?? undefined,
      value: { text: formatEther(wei), wei: wei.toString() },
      dataBytes,
      gas: big(tx.gas)?.toString(),
      maxFeePerGas: (big(tx.maxFeePerGas) ?? big(tx.gasPrice))?.toString(),
    };
    if (out.kind === "call") {
      out.call = decodeCall(data) ?? undefined;
      if (!out.call) out.selector = data.slice(0, 10);
      out.grant = spendingGrant(data) ?? undefined;
    }
    return out;
  }

  if (method === "personal_sign") {
    const raw = String(p[0] ?? "");
    let text = raw;
    let readable = !isHex(raw);
    if (isHex(raw)) {
      try {
        const decoded = hexToString(raw);
        // Readable text only: binary stays hex, so nobody approves a string of
        // replacement characters.
        // eslint-disable-next-line no-control-regex
        if (!/[\u0000-\u0008\u000e-\u001f�]/.test(decoded)) {
          text = decoded;
          readable = true;
        }
      } catch {
        /* keep hex */
      }
    }
    return { kind: "message", network, dataBytes: 0, message: { text, readable } };
  }

  // eth_signTypedData_v3 / _v4: exactly [address, typedData], the one shape
  // the wallet signs (see signing-request.ts). Only params[1] is read: showing
  // whichever object came first let a decoy be shown while params[1] was
  // signed.
  const raw = p.length === 2 ? p[1] : undefined;
  const typed: NonNullable<ApprovalDetails["typed"]> = { fields: [] };
  try {
    const td = (typeof raw === "string" ? JSON.parse(raw) : raw) as {
      types?: Record<string, Array<{ name: string; type: string }>>;
      domain?: {
        name?: string;
        version?: unknown;
        chainId?: unknown;
        verifyingContract?: string;
        salt?: unknown;
      };
      primaryType?: string;
      message?: Record<string, unknown>;
    };
    if (!td || typeof td !== "object" || !td.types || !td.primaryType)
      throw new Error("unreadable");
    typed.app = td.domain?.name ? String(td.domain.name).slice(0, 80) : undefined;
    typed.version =
      td.domain?.version !== undefined ? String(td.domain.version).slice(0, 40) : undefined;
    typed.salt = td.domain?.salt !== undefined ? String(td.domain.salt) : undefined;
    typed.contract = td.domain?.verifyingContract;
    typed.chainId = td.domain?.chainId !== undefined ? String(td.domain.chainId) : undefined;
    typed.primaryType = String(td.primaryType).slice(0, 80);
    // Every field the signature covers, read from the types, in full.
    const rows = typedRows(td.types, td.primaryType, td.message ?? {});
    const key = (n: string) => {
      const i = TYPED_KEYS.indexOf(
        n
          .split(".")
          .pop()!
          .replace(/\[\d+\]$/, ""),
      );
      return i < 0 ? TYPED_KEYS.length : i;
    };
    typed.fields = [...rows].sort((a, b) => key(a.name) - key(b.name));
    typed.risky = typedIsRisky(td.types, td.primaryType, rows);
  } catch {
    typed.unreadable = true;
    typed.fields = [
      {
        name: "data",
        value: String(typeof raw === "string" ? raw : JSON.stringify(raw ?? "")).slice(0, 600),
      },
    ];
  }
  return { kind: "typed-data", network, dataBytes: 0, typed };
}
