// The console's half of the Remix wallet: what DevStation does with each
// request the wallet script inside Remix sends (see bridge-script.ts).
//
// Remix asks the way it asks any browser wallet. DevStation answers:
//   accounts       the connected DevStation wallet; asking to connect with
//                  none connected opens DevStation's own connect screen
//   chain          QIE Testnet (1983) or QIE Mainnet (1990) only; switching
//                  switches DevStation's network too, so both agree
//   signing        the connected wallet's own provider, so the DevStation
//                  wallet shows DevStation's approval screen (and an
//                  extension wallet connected through DevStation its own)
//   reads          the connected wallet, or QIE's RPC when none is connected
// Anything else is refused: Remix gets a standard "unsupported" error.

import { formatEther, numberToHex, type Hex } from "viem";
import { devStationSignatureProblem } from "@/lib/appgen/bridge-policy";

/** Asks that move funds or sign. Never answered without the wallet. */
export const SIGNING = new Set([
  "eth_sendTransaction",
  "personal_sign",
  "eth_signTypedData_v4",
  "eth_signTypedData_v3",
]);

/** Reads Remix makes while deploying and calling. */
export const READS = new Set([
  "eth_blockNumber",
  "eth_call",
  "eth_estimateGas",
  "eth_feeHistory",
  "eth_gasPrice",
  "eth_getBalance",
  "eth_getBlockByHash",
  "eth_getBlockByNumber",
  "eth_getCode",
  "eth_getLogs",
  "eth_getStorageAt",
  "eth_getTransactionByHash",
  "eth_getTransactionCount",
  "eth_getTransactionReceipt",
  "eth_maxPriorityFeePerGas",
  "net_listening",
  "web3_clientVersion",
]);

export const QIE_CHAIN_IDS = [1983, 1990] as const;

export interface RpcError {
  code: number;
  message: string;
  /** Revert data, when the node returned some. */
  data?: Hex;
}

/** The revert data in an error or anywhere down its cause chain. */
export function revertData(error: unknown): Hex | undefined {
  let e = error as { data?: unknown; cause?: unknown } | undefined;
  for (let depth = 0; e && depth < 8; depth++) {
    const d = e.data;
    if (typeof d === "string" && /^0x[0-9a-f]*$/i.test(d) && d.length > 2) return d as Hex;
    if (d && typeof d === "object") {
      const inner = (d as { data?: unknown }).data;
      if (typeof inner === "string" && /^0x[0-9a-f]*$/i.test(inner) && inner.length > 2) {
        return inner as Hex;
      }
    }
    e = e.cause as typeof e;
  }
  return undefined;
}

export class RemixRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

const rejected = () => new RemixRpcError(4001, "Rejected in DevStation.");
const unsupported = (method: string) =>
  new RemixRpcError(4200, `${method} is not supported by DevStation Wallet.`);

export interface ConnectedWallet {
  address: `0x${string}`;
  chainId: number;
  /** The wallet's own EIP-1193 provider (DevStation's approval screen for
   *  the DevStation wallet). */
  request(method: string, params: unknown): Promise<unknown>;
}

export interface RemixRpcDeps {
  wallet(): ConnectedWallet | null;
  /** Opens DevStation's connect screen; true once a wallet is connected. */
  connect(): Promise<boolean>;
  /** DevStation's selected network, used while no wallet is connected. */
  selectedChainId(): number;
  /** Switches DevStation (and the wallet, if any) to a QIE network. */
  switchChain(chainId: number): Promise<void>;
  /** Asks the person before Remix moves DevStation onto QIE Mainnet, where
   *  transactions spend real QIE. True to go ahead. */
  confirmMainnet?(): Promise<boolean>;
  /** A read on QIE's RPC for the given chain. */
  read(chainId: number, method: string, params: unknown): Promise<unknown>;
  /** Told about every transaction sent, for DevStation's activity list. */
  sent?(info: { hash: Hex; chainId: number; tx: Record<string, unknown> }): void;
}

function chainParam(params: unknown): number {
  const first = Array.isArray(params) ? params[0] : undefined;
  const raw =
    first && typeof first === "object" ? (first as { chainId?: unknown }).chainId : undefined;
  const id =
    typeof raw === "string" ? Number.parseInt(raw, raw.startsWith("0x") ? 16 : 10) : Number(raw);
  if (!Number.isInteger(id)) throw new RemixRpcError(-32602, "Missing chainId.");
  return id;
}

function requireQie(chainId: number) {
  if (!(QIE_CHAIN_IDS as readonly number[]).includes(chainId)) {
    throw new RemixRpcError(
      4902,
      `DevStation Wallet works on QIE Testnet (1983) and QIE Mainnet (1990), not chain ${chainId}.`,
    );
  }
}

/** The address a signing request names, checked against the wallet's. */
function signerOf(method: string, params: unknown): string | undefined {
  if (!Array.isArray(params)) return undefined;
  if (method === "eth_sendTransaction") {
    const tx = params[0] as { from?: unknown } | undefined;
    return typeof tx?.from === "string" ? tx.from : undefined;
  }
  if (method === "personal_sign") return typeof params[1] === "string" ? params[1] : undefined;
  return typeof params[0] === "string" ? params[0] : undefined;
}

const hexToBig = (v: unknown): bigint | null => {
  if (typeof v !== "string" || !/^0x[0-9a-f]*$/i.test(v)) return null;
  return BigInt(v === "0x" ? 0 : v);
};

/**
 * Before the approval screen: can the wallet pay for this at all? A wallet
 * without test QIE would otherwise be asked to approve a send that can only
 * fail. The message starts "insufficient funds", the wording wallets use, so
 * Remix shows it as such. Best effort: if a read fails, the send goes on and
 * the network decides.
 */
async function requireFunds(wallet: ConnectedWallet, params: unknown) {
  const tx = (Array.isArray(params) ? params[0] : null) as Record<string, unknown> | null;
  if (!tx) return;
  try {
    const gas = hexToBig(tx.gas);
    if (gas === null) return;
    const price =
      hexToBig(tx.maxFeePerGas) ??
      hexToBig(tx.gasPrice) ??
      hexToBig(await wallet.request("eth_gasPrice", []));
    const balance = hexToBig(await wallet.request("eth_getBalance", [wallet.address, "latest"]));
    if (price === null || balance === null) return;
    const need = gas * price + (hexToBig(tx.value) ?? 0n);
    if (balance >= need) return;
    const qie = formatEther;
    throw new RemixRpcError(
      -32000,
      `insufficient funds for gas * price + value: this wallet has ${qie(balance)} QIE and needs about ${qie(need)} QIE.` +
        (wallet.chainId === 1983
          ? ' Get free test QIE with "Get 1 test QIE" in DevStation\'s wallet panel.'
          : ""),
    );
  } catch (error) {
    if (error instanceof RemixRpcError) throw error;
  }
}

/**
 * QIE's eth_estimateGas comes back too low for anything that writes storage
 * (about 24k for a write that needs about 275k; see lib/contracts.ts), and
 * Remix uses the estimate as the gas limit, so writes would run out of gas.
 * The limit Remix gets is padded; only the gas actually used is paid.
 */
export function padGas(estimate: unknown): unknown {
  const est = hexToBig(estimate);
  if (est === null) return estimate;
  const padded = est * 4n > est + 300_000n ? est * 4n : est + 300_000n;
  return numberToHex(padded < 30_000_000n ? padded : 30_000_000n);
}

export async function handleRemixRpc(
  method: string,
  params: unknown,
  deps: RemixRpcDeps,
): Promise<unknown> {
  const wallet = deps.wallet();
  const chainId = wallet?.chainId ?? deps.selectedChainId();

  switch (method) {
    case "eth_chainId":
      return numberToHex(chainId);
    case "net_version":
      return String(chainId);
    case "eth_accounts":
      return wallet ? [wallet.address] : [];
    case "eth_requestAccounts": {
      if (wallet) return [wallet.address];
      if (!(await deps.connect())) throw rejected();
      const now = deps.wallet();
      if (!now) throw rejected();
      return [now.address];
    }
    case "wallet_requestPermissions": {
      const now = wallet ?? ((await deps.connect()) ? deps.wallet() : null);
      if (!now) throw rejected();
      return [{ parentCapability: "eth_accounts" }];
    }
    case "wallet_getPermissions":
      return wallet ? [{ parentCapability: "eth_accounts" }] : [];
    case "wallet_switchEthereumChain":
    case "wallet_addEthereumChain": {
      const target = chainParam(params);
      requireQie(target);
      if (target === chainId) return null;
      // Remix (or code running in it) moving the wallet onto Mainnet is asked
      // about first: after that, every send spends real QIE.
      if (target === 1990 && deps.confirmMainnet && !(await deps.confirmMainnet())) {
        throw rejected();
      }
      await deps.switchChain(target);
      return null;
    }
  }

  if (SIGNING.has(method)) {
    if (!wallet) throw new RemixRpcError(4100, "Connect a DevStation wallet first.");
    const signer = signerOf(method, params);
    if (signer && signer.toLowerCase() !== wallet.address.toLowerCase()) {
      throw new RemixRpcError(
        4100,
        `Remix asked to sign as ${signer}, but DevStation's wallet is ${wallet.address}.`,
      );
    }
    requireQie(wallet.chainId);
    const problem = devStationSignatureProblem(method, Array.isArray(params) ? params : []);
    if (problem) throw new RemixRpcError(4100, problem);
    if (method === "eth_sendTransaction") await requireFunds(wallet, params);
    const result = await wallet.request(method, params);
    if (method === "eth_sendTransaction" && typeof result === "string") {
      const tx = (Array.isArray(params) ? params[0] : {}) as Record<string, unknown>;
      deps.sent?.({ hash: result as Hex, chainId: wallet.chainId, tx });
    }
    return result;
  }

  if (READS.has(method)) {
    const result = wallet
      ? await wallet.request(method, params)
      : await deps.read(chainId, method, params);
    return method === "eth_estimateGas" ? padGas(result) : result;
  }

  throw unsupported(method);
}

/** The error as the wallet script hands it to Remix. */
export function toRpcError(error: unknown): RpcError {
  if (error instanceof RemixRpcError) return { code: error.code, message: error.message };
  const e = error as { code?: unknown; message?: unknown; shortMessage?: unknown; cause?: unknown };
  const code = typeof e?.code === "number" ? e.code : -32603;
  // viem wraps a declined approval as UserRejectedRequestError (code 4001).
  const message =
    (typeof e?.shortMessage === "string" && e.shortMessage) ||
    (typeof e?.message === "string" && e.message) ||
    "Request failed.";
  // The network refused for lack of funds: say it in the words wallets use,
  // which Remix (through ethers) recognises and shows as such.
  const full = `${typeof e?.message === "string" ? e.message : ""} ${message}`;
  if (/insufficient funds|exceeds the balance/i.test(full)) {
    return { code: -32000, message: "insufficient funds for gas * price + value" };
  }
  // Revert data (a custom error or require message, ABI-encoded) is what Remix
  // decodes to say why a call failed: passed on, from wherever viem put it.
  const data = revertData(error);
  return data
    ? { code, message: message.slice(0, 500), data }
    : { code, message: message.slice(0, 500) };
}
