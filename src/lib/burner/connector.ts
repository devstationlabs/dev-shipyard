// A wagmi connector for the in-app generated burner wallet. It exposes the
// unlocked viem account through a minimal EIP-1193 provider so the rest of the
// app (deploys, writes, signing) treats it like any injected wallet.
//
// The account is held in module memory and only populated after the vault is
// unlocked (see ./vault and ./store). Locking clears it.

import { createConnector } from "wagmi";
import {
  createPublicClient,
  createWalletClient,
  isHex,
  numberToHex,
  type EIP1193Parameters,
  type Hex,
} from "viem";
import type { HDAccount } from "viem/accounts";
import {
  qieTestnet,
  qieMainnet,
  DEFAULT_WORK_CHAIN,
  SUPPORTED_CHAINS,
  rpcTransport,
} from "../chains";
import { useNetworkPref } from "../active-chain";
import { clearBurnerSession, pauseBurnerSession } from "./session";
import { loadVault } from "./vault";
import { dripMessage } from "../sponsor/drip";
import { askApproval } from "./approval";
import { canonicalSigningRequest, SigningRequestError } from "./signing-request";

let activeAccount: HDAccount | null = null;
// Starts on the network building starts on (DEFAULT_WORK_CHAIN), and connect()
// moves it to the network the user has selected. Starting anywhere else opened
// every burner session with a network-mismatch prompt.
let activeChainId: number = DEFAULT_WORK_CHAIN.id;
const listeners = new Set<(account: HDAccount | null) => void>();
/** Signing requests between arrival and answer. While any is open the network
 *  cannot be switched: what was approved is what gets signed. */
let openSigningRequests = 0;

/** True while a signing request is waiting for, or being given, approval. */
export function signingInProgress(): boolean {
  return openSigningRequests > 0;
}

function switchRefused(): Error {
  return Object.assign(
    new Error(
      "A request is waiting for approval in DevStation. Answer it before switching network.",
    ),
    { code: -32002 },
  );
}
const disconnectListeners = new Set<() => void>();
/** Told when a page switches the wallet's network through the provider, so
 *  wagmi (and everything that reads the network from it) follows. */
const chainListeners = new Set<(chainId: number) => void>();

/** Called when wagmi disconnects the burner, after the session is cleared. The
 *  store subscribes so its `unlocked` flag follows (it imports this module, so
 *  the dependency can't point the other way). */
export function onBurnerDisconnect(fn: () => void): () => void {
  disconnectListeners.add(fn);
  return () => disconnectListeners.delete(fn);
}

/** Set (or clear) the unlocked burner account and notify the connector. */
export function setBurnerAccount(account: HDAccount | null) {
  activeAccount = account;
  for (const fn of listeners) fn(account);
}

export function getBurnerAccount(): HDAccount | null {
  return activeAccount;
}

function chainById(id: number) {
  return SUPPORTED_CHAINS.find((c) => c.id === id) ?? DEFAULT_WORK_CHAIN;
}

// --- signing confirmation --------------------------------------------------
//
// An injected wallet shows its own approval popup for every signature; the
// burner has no UI of its own, so without this any script on the page (or a
// bug) could send funds or sign a permit silently. Every method that spends or
// signs goes through confirmSigningRequest; read-only RPC never does.

const SIGNING_METHODS = new Set([
  "eth_sendTransaction",
  "personal_sign",
  "eth_signTypedData_v4",
  "eth_signTypedData_v3",
]);

/** True when the request may proceed: either it doesn't sign, or the person
 *  approved it on DevStation's approval screen (see ./approval and
 *  components/web3/TxApprovalDialog). With no screen to show it on (SSR, a
 *  worker, a page without the dialog) it is refused, never signed unasked. */
export async function confirmSigningRequest(
  method: string,
  params: unknown,
  chainId: number,
  ask: (
    method: string,
    params: unknown,
    chainId: number,
    origin?: string,
  ) => boolean | Promise<boolean> = (m, p, c, o) =>
    askApproval(m, p, c, activeAccount?.address ?? "", undefined, o),
  origin?: string,
): Promise<boolean> {
  if (!SIGNING_METHODS.has(method)) return true;
  return !!(await ask(method, params, chainId, origin));
}

/**
 * Sign DevStation's testnet funds request with the built-in wallet, without
 * the approval screen. It can only sign that one fixed text (built here from
 * the address and a time), which moves nothing: anything else a page or code
 * asks to sign goes through the provider and the approval screen.
 */
export async function signTestnetFundsRequest(issuedAt: number): Promise<{
  address: `0x${string}`;
  signature: `0x${string}`;
}> {
  if (!activeAccount) throw new Error("Wallet locked");
  const address = activeAccount.address;
  return {
    address,
    signature: await activeAccount.signMessage({ message: dripMessage({ address, issuedAt }) }),
  };
}

type RpcTx = Record<string, unknown>;
const big = (v: unknown): bigint | undefined =>
  v === undefined || v === null || v === "" ? undefined : BigInt(v as string | number | bigint);

/**
 * An eth_sendTransaction request as JSON-RPC sends it (hex quantities,
 * `type: "0x2"`) in the form viem's sendTransaction takes (bigints,
 * `type: "eip1559"`). Passing it through unchanged made viem read an EIP-1559
 * request as a legacy one and refuse it, which broke every caller that speaks
 * plain JSON-RPC: Remix, ethers, any dapp. `from` is dropped: the account
 * signing is the wallet's own.
 */
export function toViemTransaction(tx: RpcTx) {
  const typeOf: Record<string, "legacy" | "eip2930" | "eip1559"> = {
    "0x0": "legacy",
    "0x00": "legacy",
    legacy: "legacy",
    "0x1": "eip2930",
    "0x01": "eip2930",
    eip2930: "eip2930",
    "0x2": "eip1559",
    "0x02": "eip1559",
    eip1559: "eip1559",
  };
  const maxFeePerGas = big(tx.maxFeePerGas);
  const maxPriorityFeePerGas = big(tx.maxPriorityFeePerGas);
  const gasPrice = big(tx.gasPrice);
  const type =
    typeof tx.type === "string" && typeOf[tx.type]
      ? typeOf[tx.type]
      : maxFeePerGas !== undefined || maxPriorityFeePerGas !== undefined
        ? "eip1559"
        : undefined;
  const out: Record<string, unknown> = {
    to: typeof tx.to === "string" && tx.to ? tx.to : undefined,
    data: (tx.data ?? tx.input) as Hex | undefined,
    value: big(tx.value),
    gas: big(tx.gas ?? tx.gasLimit),
    nonce: tx.nonce === undefined || tx.nonce === null ? undefined : Number(tx.nonce),
    accessList: tx.accessList,
    type,
  };
  if (type === "eip1559") {
    out.maxFeePerGas = maxFeePerGas;
    out.maxPriorityFeePerGas = maxPriorityFeePerGas;
  } else {
    out.gasPrice = gasPrice;
  }
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/** EIP-1193 "user rejected": code 4001 is what viem/wagmi map to
 *  UserRejectedRequestError, so callers treat it like a declined popup. */
function userRejected(): Error {
  return Object.assign(new Error("User rejected the request."), { code: 4001 });
}

/** A filled-in transaction as JSON-RPC writes it: what the approval screen
 *  shows, field for field, as what will be signed. */
export function toRpcTransaction(tx: Record<string, unknown>): Record<string, unknown> {
  const hex = (v: unknown) => (typeof v === "bigint" ? numberToHex(v) : v);
  const out: Record<string, unknown> = {
    to: tx.to ?? undefined,
    data: tx.data ?? undefined,
    value: hex(tx.value ?? 0n),
    gas: hex(tx.gas),
    gasPrice: hex(tx.gasPrice),
    maxFeePerGas: hex(tx.maxFeePerGas),
    maxPriorityFeePerGas: hex(tx.maxPriorityFeePerGas),
    type:
      tx.type === "eip1559"
        ? "0x2"
        : tx.type === "eip2930"
          ? "0x1"
          : tx.type === "legacy"
            ? "0x0"
            : tx.type,
    accessList: tx.accessList,
  };
  for (const k of Object.keys(out)) if (out[k] === undefined || out[k] === null) delete out[k];
  return out;
}

export interface ProviderDeps {
  /** Whether the unlocked wallet is an instant wallet with no password. */
  quick?: () => boolean;
  /** Fills in gas, fees and type (not the nonce, so queued requests don't
   *  collide) on the given chain. */
  prepare(
    account: HDAccount,
    chainId: number,
    tx: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  /** Sends exactly the prepared transaction on the given chain. */
  send(account: HDAccount, chainId: number, tx: Record<string, unknown>): Promise<Hex>;
  /** Read-only RPC on the given chain. */
  read(chainId: number, method: string, params: unknown): Promise<unknown>;
  ask?: Parameters<typeof confirmSigningRequest>[3];
}

const liveDeps: ProviderDeps = {
  async prepare(account, chainId, tx) {
    const chain = chainById(chainId);
    const wallet = createWalletClient({ account, chain, transport: rpcTransport(chain) });
    const prepared = await wallet.prepareTransactionRequest({
      ...(toViemTransaction(tx) as object),
      account,
      chain,
      parameters: ["fees", "gas", "type"],
    } as never);
    return prepared as unknown as Record<string, unknown>;
  },
  async send(account, chainId, tx) {
    const chain = chainById(chainId);
    const wallet = createWalletClient({ account, chain, transport: rpcTransport(chain) });
    return wallet.sendTransaction({ ...(tx as object), account, chain } as never);
  },
  read(chainId, method, params) {
    const chain = chainById(chainId);
    return createPublicClient({ chain, transport: rpcTransport(chain) }).request({
      method,
      params,
    } as never);
  },
};

// Minimal EIP-1193 provider: signing methods use the local account; everything
// else is forwarded to the chain's HTTP RPC.
//
// A signing request is bound, when it arrives, to the account and network it
// will be signed with. The approval screen shows that network, the wallet
// signs on it, and the network cannot be switched while it is open: a page
// switching Testnet to Mainnet behind an open approval used to have real QIE
// sent on Mainnet after "QIE Testnet" was approved. A transaction is filled in
// (gas, fees, type) before it is shown, so the fee on screen is the fee that
// can be paid.
export function makeProvider(deps: ProviderDeps = liveDeps) {
  const isQuickWallet = deps.quick ?? (() => !!loadVault()?.quick);
  async function sign(method: string, params: unknown, origin?: string): Promise<unknown> {
    const account = activeAccount;
    if (!account) throw new Error("Wallet locked");
    const chainId = activeChainId;
    if (!SUPPORTED_CHAINS.some((c) => c.id === chainId)) {
      throw Object.assign(new Error(`Unsupported chain ${chainId}`), { code: 4901 });
    }
    // An instant wallet (no password, kept unlocked by a device key) is for
    // test QIE. Real funds need a wallet secured with a password first.
    if (isQuickWallet() && chainById(chainId).id === qieMainnet.id) {
      throw Object.assign(
        new Error(
          "Set a password for this instant wallet before using it on QIE Mainnet (Wallet → Secure wallet).",
        ),
        { code: 4100 },
      );
    }
    let request;
    try {
      request = canonicalSigningRequest(method, params, account.address, chainId);
    } catch (error) {
      if (error instanceof SigningRequestError) {
        throw Object.assign(new Error(error.message), { code: error.code });
      }
      throw error;
    }
    openSigningRequests++;
    let tx: Record<string, unknown> | null = null;
    try {
      let shown: unknown = request.params;
      if (request.method === "eth_sendTransaction") {
        tx = await deps.prepare(account, chainId, request.params[0]);
        shown = [toRpcTransaction(tx)];
      }
      if (!(await confirmSigningRequest(method, shown, chainId, deps.ask, origin))) {
        throw userRejected();
      }
    } finally {
      openSigningRequests--;
    }
    if (activeAccount?.address !== account.address) {
      throw Object.assign(new Error("The wallet changed while the request was open."), {
        code: 4100,
      });
    }
    switch (request.method) {
      case "eth_sendTransaction":
        return deps.send(account, chainId, tx!);
      case "personal_sign":
        return account.signMessage({
          message: isHex(request.params[0]) ? { raw: request.params[0] } : request.params[0],
        });
      default:
        return account.signTypedData(request.typed as never);
    }
  }

  async function request({
    method,
    params,
    origin,
  }: EIP1193Parameters & { origin?: string }): Promise<unknown> {
    if (SIGNING_METHODS.has(method)) return sign(method, params, origin);
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts":
        return activeAccount ? [activeAccount.address] : [];
      case "eth_chainId":
        return numberToHex(activeChainId);
      case "wallet_switchEthereumChain": {
        const target = Number((params as [{ chainId: Hex }])[0].chainId);
        if (!SUPPORTED_CHAINS.some((c) => c.id === target)) {
          throw new Error(`Unsupported chain ${target}`);
        }
        if (target !== activeChainId && openSigningRequests > 0) throw switchRefused();
        if (target !== activeChainId) {
          activeChainId = target;
          for (const fn of chainListeners) fn(target);
        }
        return null;
      }
      case "eth_sign":
      case "eth_signTypedData":
      case "eth_signTransaction":
        // Not implemented, and must not fall through to the node below.
        throw Object.assign(new Error(`${method} is not supported by DevStation Wallet`), {
          code: 4200,
        });
      default:
        // Read-only RPC methods → forward to the node.
        return deps.read(activeChainId, method, params);
    }
  }

  return { request };
}

/** Test hook: set the network the wallet is on. */
export function setBurnerChainForTest(chainId: number) {
  activeChainId = chainId;
}

const provider = makeProvider();

export function burnerConnector() {
  return createConnector((config) => ({
    id: "devstation-burner",
    name: "DevStation Wallet",
    type: "burner",
    async setup() {
      chainListeners.add((chainId) => config.emitter.emit("change", { chainId }));
      listeners.add((account) => {
        if (account) {
          config.emitter.emit("change", {
            accounts: [account.address],
            chainId: activeChainId,
          });
        } else {
          config.emitter.emit("disconnect");
        }
      });
    },
    async connect({ chainId } = {}) {
      if (!activeAccount) throw new Error("No burner wallet unlocked");
      // No explicit chain: follow the network the user picked in the app.
      const target = chainId ?? useNetworkPref.getState().preferredChainId;
      if (SUPPORTED_CHAINS.some((c) => c.id === target)) activeChainId = target;
      // `accounts` cast: wagmi's connect return is generic over `withCapabilities`,
      // which a concrete value can't satisfy. The runtime shape is correct.
      return { accounts: [activeAccount.address] as never, chainId: activeChainId };
    },
    async disconnect() {
      // Disconnect means LOCK: drop the in-memory key and the unlocked-session
      // blob, so the next load asks for the password instead of silently
      // restoring and reconnecting (the README promises sessions are "cleared
      // only on disconnect"). The account is cleared directly rather than via
      // setBurnerAccount, whose listener would emit a second "disconnect" into
      // the disconnect wagmi is already running. The encrypted vault stays.
      activeAccount = null;
      // An instant wallet has no password to come back with: pause it rather
      // than clear the only copy of its key (see session.ts).
      if (loadVault()?.quick) pauseBurnerSession();
      else clearBurnerSession();
      for (const fn of disconnectListeners) fn();
    },
    async getAccounts() {
      return activeAccount ? [activeAccount.address] : [];
    },
    async getChainId() {
      return activeChainId;
    },
    async getProvider() {
      return provider;
    },
    async isAuthorized() {
      return !!activeAccount;
    },
    async switchChain({ chainId }) {
      // Only the networks this wallet supports: an unknown id must never
      // fall back to another chain at send time.
      if (!SUPPORTED_CHAINS.some((c) => c.id === chainId)) {
        throw Object.assign(new Error(`Unsupported chain ${chainId}`), { code: 4902 });
      }
      if (chainId !== activeChainId && openSigningRequests > 0) throw switchRefused();
      activeChainId = chainId;
      const chain = chainById(chainId);
      config.emitter.emit("change", { chainId });
      return chain;
    },
    onAccountsChanged() {},
    onChainChanged() {},
    onDisconnect() {},
  }));
}

export { qieTestnet, qieMainnet };
