import { describe, expect, it } from "bun:test";
import { toFunctionSelector } from "viem";
import {
  allowanceToApprove,
  hasMaxPriceVariants,
  networkMismatchProblem,
  payCall,
} from "./pay-call";

const sel = (sig: string) => toFunctionSelector(sig).slice(2);
const withVariants =
  "0x6080" +
  sel("buyWithMaxPrice(uint256,uint256)") +
  "00" +
  sel("recordDeployWithMaxPrice(uint256,uint256)") +
  sel("featureWithMaxPrice(uint256,uint256,uint256)");
const original = "0x6080" + sel("buy(uint256)") + sel("recordDeploy(uint256)");

describe("max-price support", () => {
  it("is read from the deployed bytecode", () => {
    expect(hasMaxPriceVariants(withVariants)).toBe(true);
    expect(hasMaxPriceVariants("0x" + withVariants.slice(2).toUpperCase())).toBe(true);
    expect(hasMaxPriceVariants(original)).toBe(false);
    expect(hasMaxPriceVariants("0x")).toBe(false);
    expect(hasMaxPriceVariants(undefined)).toBe(false);
  });
});

describe("payCall", () => {
  it("uses the max-price variant, capping at the quoted amount", () => {
    expect(
      payCall({
        functionName: "buy",
        args: [7n],
        currency: "QUSDC",
        amount: 5_000_000n,
        maxPrice: true,
      }),
    ).toEqual({ functionName: "buyWithMaxPrice", args: [7n, 5_000_000n], value: 0n });
    expect(
      payCall({
        functionName: "feature",
        args: [7n, 3n],
        currency: "QIE",
        amount: 30n,
        maxPrice: true,
      }),
    ).toEqual({ functionName: "featureWithMaxPrice", args: [7n, 3n, 30n], value: 30n });
    expect(
      payCall({
        functionName: "recordDeploy",
        args: [2n],
        currency: "QIE",
        amount: 0n,
        maxPrice: true,
      }),
    ).toEqual({ functionName: "recordDeployWithMaxPrice", args: [2n, 0n], value: 0n });
  });

  it("falls back to the original call on a contract without the variants", () => {
    expect(
      payCall({ functionName: "buy", args: [7n], currency: "QIE", amount: 9n, maxPrice: false }),
    ).toEqual({ functionName: "buy", args: [7n], value: 9n });
  });

  it("never rewrites a tip, whose amount is already explicit", () => {
    expect(
      payCall({
        functionName: "tip",
        args: [1n, 4n],
        currency: "QUSDC",
        amount: 4n,
        maxPrice: true,
      }),
    ).toEqual({ functionName: "tip", args: [1n, 4n], value: 0n });
  });
});

describe("allowanceToApprove", () => {
  it("asks for the amount when the allowance is short", () => {
    expect(allowanceToApprove({ current: 0n, amount: 10n, maxPrice: true })).toBe(10n);
    expect(allowanceToApprove({ current: 9n, amount: 10n, maxPrice: false })).toBe(10n);
  });
  it("keeps a larger allowance only when the price is capped on chain", () => {
    expect(allowanceToApprove({ current: 100n, amount: 10n, maxPrice: true })).toBeNull();
    expect(allowanceToApprove({ current: 100n, amount: 10n, maxPrice: false })).toBe(10n);
    expect(allowanceToApprove({ current: 10n, amount: 10n, maxPrice: false })).toBeNull();
  });
  it("needs nothing for a free payment", () => {
    expect(allowanceToApprove({ current: 0n, amount: 0n, maxPrice: false })).toBeNull();
  });
});

describe("networkMismatchProblem", () => {
  it("blocks a write when the wallet is on another network", () => {
    const problem = networkMismatchProblem(1983, 1990);
    expect(problem).toContain("QIE Testnet");
    expect(problem).toContain("QIE Mainnet");
    expect(problem).toContain("nothing was sent");
    expect(networkMismatchProblem(1, 1983)).toContain("chain 1");
  });
  it("allows it when they agree, or when no wallet chain is known yet", () => {
    expect(networkMismatchProblem(1990, 1990)).toBeNull();
    expect(networkMismatchProblem(undefined, 1990)).toBeNull();
  });
});
