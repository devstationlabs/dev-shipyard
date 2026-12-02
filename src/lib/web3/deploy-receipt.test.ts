import { describe, expect, test } from "bun:test";
import { deployReceiptProblem } from "./deploy-receipt";
import { padGasEstimate, MAX_TX_GAS } from "@/lib/contracts";

const ADDR = "0x1111111111111111111111111111111111111111";

describe("deployReceiptProblem", () => {
  test("a successful deploy with an address is fine", () => {
    expect(deployReceiptProblem({ status: "success", contractAddress: ADDR })).toBeNull();
  });

  test("a reverted deploy is a failure even when the node reports an address", () => {
    const why = deployReceiptProblem({
      status: "reverted",
      contractAddress: ADDR,
      blockNumber: 42n,
    });
    expect(why).toContain("reverted");
    expect(why).toContain("block 42");
  });

  test("a success without an address is a failure", () => {
    expect(deployReceiptProblem({ status: "success", contractAddress: null })).toContain(
      "no contract address",
    );
  });
});

describe("padGasEstimate", () => {
  test("pads small storage writes by at least 300k", () => {
    expect(padGasEstimate(24_000n)).toBe(324_000n);
  });
  test("quadruples large estimates", () => {
    expect(padGasEstimate(1_000_000n)).toBe(4_000_000n);
  });
  test("never exceeds the block gas limit", () => {
    expect(padGasEstimate(50_000_000n)).toBe(MAX_TX_GAS);
  });
});
