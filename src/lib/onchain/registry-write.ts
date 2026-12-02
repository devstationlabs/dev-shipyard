// Sending a write to a DevStation registry contract, the careful way.
//
// The steps useMarketplace takes for every payment, as one function with its
// wallet and RPC calls passed in, so TemplateRegistry writes take the same
// steps and the order can be tested:
//   1. the contract must have code on the network the page shows (the
//      TemplateRegistry is deployed on QIE Mainnet only);
//   2. a wallet on another network is asked to switch, then checked again
//      from its live state;
//   3. the transaction names that chainId;
//   4. its receipt is awaited, and a revert is an error, not a success.

import { needsNetworkSwitch } from "../marketplace/networks";
import { networkMismatchProblem } from "../marketplace/pay-call";

export interface RegistryWriteDeps {
  chainId: number;
  address: `0x${string}` | "";
  /** What contract this is, for messages: "The template registry". */
  what: string;
  networkName: string;
  account: string | undefined;
  getCode: (address: `0x${string}`) => Promise<string | undefined>;
  walletChainId: () => number | undefined;
  switchChain: (chainId: number) => Promise<unknown>;
  send: (chainId: number) => Promise<`0x${string}`>;
  waitForReceipt: (hash: `0x${string}`) => Promise<{ status: string; blockNumber?: bigint }>;
}

export async function sendRegistryWrite(d: RegistryWriteDeps): Promise<`0x${string}`> {
  if (!d.address) throw new Error(`${d.what} is not on ${d.networkName}.`);
  if (!d.account) throw new Error("Connect a wallet first.");
  const code = await d.getCode(d.address);
  if (!code || code === "0x") {
    throw new Error(`${d.what} is not deployed on ${d.networkName}: nothing was sent.`);
  }
  if (needsNetworkSwitch(d.walletChainId(), d.chainId)) await d.switchChain(d.chainId);
  const mismatch = networkMismatchProblem(d.walletChainId(), d.chainId);
  if (mismatch) throw new Error(mismatch);
  const hash = await d.send(d.chainId);
  const receipt = await d.waitForReceipt(hash);
  if (receipt.status !== "success") {
    throw new Error(
      `The transaction reverted on chain${receipt.blockNumber !== undefined ? ` (block ${receipt.blockNumber})` : ""}. Nothing was recorded; only the network fee was spent.`,
    );
  }
  return hash;
}
