import { qieMainnet } from "@/lib/chains";

// Chains eligible for a gas top-up: mainnet-only per chain family, since
// every testnet here already has a public faucet. Shared between the server
// route (api.sponsor-topup.ts) and every client call site that decides
// whether to show the "Gas-free deploy" option at all (DeployPanel,
// launchkit.deploy, useCodeAgent), so the eligibility check lives in exactly
// one place instead of being copy-pasted per call site.
export const SPONSOR_ELIGIBLE_CHAIN_IDS = new Set<number>([qieMainnet.id]);

export function isSponsorEligibleChain(chainId: number): boolean {
  return SPONSOR_ELIGIBLE_CHAIN_IDS.has(chainId);
}

// Shared sizing math for a gas top-up: used by BOTH the server route that
// actually sends the top-up (api.sponsor-topup.ts) and the client-side
// checks that decide whether to offer sponsorship at all (the "Gas-free
// deploy" checkbox goes inert when a wallet already has enough). Both sides
// must agree on what "enough" means, or the UI could hide the option for a
// wallet the server would have actually topped up, or vice versa: this
// file is the single source of truth for that threshold, not duplicated
// inline in each place that needs it.
//
// The margin is deliberately generous, not a tight "just above cost" number:
// this is sizing a WALLET TOP-UP from ONE eth_estimateGas call, checked
// against a SEPARATE eth_estimateGas call the actual deploy makes moments
// later. QIE's estimator has been observed to return meaningfully different
// numbers for back-to-back calls against the identical transaction: a
// smaller margin here once undershot the real need by roughly 2x, silently
// reporting "wallet already had enough" for a wallet that didn't. Erring
// generous costs a small fraction of a native token at this chain's gas
// price; erring short wastes an entire deploy attempt after a full compile
// cycle.
/** EIP-3860's ceiling on contract creation code. */
export const MAX_INITCODE_BYTES = 49_152;
/** EIP-170's ceiling on deployed code. */
export const MAX_RUNTIME_BYTES = 24_576;
/** What a constructor may spend beyond storing its code: room for a few
 *  dozen storage writes, which is what real constructors do. */
export const CONSTRUCTOR_ALLOWANCE_GAS = 600_000n;

/**
 * The most gas a deploy of `initcodeBytes` bytes is SPONSORED for, computed by
 * the server from the code's size alone: intrinsic gas, the CREATE, the
 * calldata, the code deposit (at most the runtime ceiling) and a constructor
 * allowance. The requester's own estimate is used only when it is lower, so a
 * constructor written to burn gas cannot size its own payout.
 */
export function boundedDeployGas(initcodeBytes: number): bigint {
  const n = BigInt(Math.max(0, initcodeBytes));
  const words = (n + 31n) / 32n;
  const deposit = 200n * BigInt(Math.min(initcodeBytes, MAX_RUNTIME_BYTES));
  return 21_000n + 32_000n + 16n * n + 2n * words + deposit + CONSTRUCTOR_ALLOWANCE_GAS;
}

export function paddedTopupCost(
  gasEstimate: bigint,
  gasPrice: bigint,
  extraGas: bigint = 0n,
): bigint {
  const paddedGas = gasEstimate * 10n + extraGas;
  const paddedPrice = (gasPrice * 3n) / 2n;
  return paddedGas * paddedPrice;
}
