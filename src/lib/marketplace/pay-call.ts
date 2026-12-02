// Which DevStationMarketplace function a payment calls, and with what.
//
// The contract has two shapes of every priced call: the original (`buy`,
// `recordDeploy`, `feature`), which charges whatever the price is when the
// transaction lands, and a `…WithMaxPrice` variant that reverts if the price
// has gone above what the buyer was shown. For QIE the exact msg.value already
// caps the charge, but for QUSDC the contract pulls tokens up to the buyer's
// allowance, so a creator raising the price between the quote and the
// transaction could take more than was shown. The max-price variants close
// that gap and are used whenever the deployed contract has them.
//
// Neither deployed marketplace has them: QIE Mainnet's and QIE Testnet's were
// both deployed before the variants existed and answer only the original
// shape (src/lib/onchain/capabilities.ts, pinned against their bytecode).
// There the allowance is set to exactly the quoted amount instead, so it
// cannot be drawn on for more. A marketplace set by env is checked from its
// bytecode with hasMaxPriceVariants.

import { toFunctionSelector } from "viem";
import { CHAIN_CONFIG } from "../chains";

const chainName = (id: number) =>
  CHAIN_CONFIG[id as keyof typeof CHAIN_CONFIG]?.name ?? `chain ${id}`;

export type PayFunction = "buy" | "recordDeploy" | "tip" | "feature";
export type PayCurrency = "QIE" | "QUSDC";

export interface PayCall {
  functionName:
    | "buy"
    | "buyWithMaxPrice"
    | "recordDeploy"
    | "recordDeployWithMaxPrice"
    | "tip"
    | "feature"
    | "featureWithMaxPrice";
  args: readonly bigint[];
  value: bigint;
}

const MAX_PRICE_SIGNATURES = {
  buy: "buyWithMaxPrice(uint256,uint256)",
  recordDeploy: "recordDeployWithMaxPrice(uint256,uint256)",
  feature: "featureWithMaxPrice(uint256,uint256,uint256)",
} as const;

/** Whether deployed bytecode carries every max-price variant. Reading the
 *  selectors out of the code is enough: a dispatcher compares the 4-byte
 *  selector as a PUSH4 immediate, so a function the contract answers has its
 *  selector in the runtime code. */
export function hasMaxPriceVariants(code: string | undefined | null): boolean {
  if (!code || code === "0x") return false;
  const body = code.toLowerCase();
  return Object.values(MAX_PRICE_SIGNATURES).every((sig) =>
    body.includes(toFunctionSelector(sig).slice(2)),
  );
}

/** The call for a payment of `amount` in `currency`. `args` are the original
 *  function's arguments (id, then days or amount). */
export function payCall(input: {
  functionName: PayFunction;
  args: readonly bigint[];
  currency: PayCurrency;
  amount: bigint;
  maxPrice: boolean;
}): PayCall {
  const { functionName, args, currency, amount, maxPrice } = input;
  const value = currency === "QIE" ? amount : 0n;
  if (!maxPrice || functionName === "tip") return { functionName, args, value };
  return {
    functionName: `${functionName}WithMaxPrice`,
    args: [...args, amount],
    value,
  };
}

/** The allowance to approve before a QUSDC payment, or null when what is
 *  already approved will do. With the max-price variants any allowance at or
 *  above the amount is safe; without them an allowance above the amount is
 *  lowered to exactly the amount, so a raised price cannot draw on the rest. */
export function allowanceToApprove(input: {
  current: bigint;
  amount: bigint;
  maxPrice: boolean;
}): bigint | null {
  const { current, amount, maxPrice } = input;
  if (amount === 0n) return null;
  if (current < amount) return amount;
  if (!maxPrice && current > amount) return amount;
  return null;
}

/** Why a marketplace write must not be sent: the wallet is on a different
 *  network from the one the page shows. Writes name the selected chain, so a
 *  wallet elsewhere would either refuse or, worse, pay an address that holds
 *  no marketplace there. Null when the two agree. */
export function networkMismatchProblem(
  walletChainId: number | undefined,
  selectedChainId: number,
): string | null {
  if (walletChainId === undefined || walletChainId === selectedChainId) return null;
  const want = chainName(selectedChainId);
  const have = chainName(walletChainId);
  return `Your wallet is on ${have}, but this page is showing ${want}. Switch your wallet to ${want} first; nothing was sent.`;
}
