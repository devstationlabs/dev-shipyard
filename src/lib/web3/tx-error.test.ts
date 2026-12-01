import { describe, expect, test } from "bun:test";
import { BaseError, UserRejectedRequestError } from "viem";
import { isUserRejection, txErrorMessage } from "./tx-error";

describe("txErrorMessage", () => {
  test("a rejection anywhere in the cause chain reads as cancelled", () => {
    const inner = new UserRejectedRequestError(new Error("User rejected the request."));
    const outer = new BaseError("Execution failed with data 0x" + "ab".repeat(4000), {
      cause: inner,
    });
    expect(isUserRejection(outer)).toBe(true);
    expect(txErrorMessage(outer, "Deploy failed")).toMatch(/^Cancelled/);
    expect(isUserRejection(Object.assign(new Error("x"), { code: 4001 }))).toBe(true);
  });

  test("keeps the short message, never the raw request", () => {
    const err = new BaseError("insufficient funds for gas", {
      details: "data: 0x" + "00".repeat(5000),
    });
    const msg = txErrorMessage(err, "Deploy failed");
    expect(msg).toBe("insufficient funds for gas");
  });

  test("first line only, capped, with a fallback", () => {
    expect(txErrorMessage(new Error("first\nsecond"), "f")).toBe("first");
    expect(txErrorMessage(new Error("x".repeat(500)), "f").length).toBeLessThanOrEqual(201);
    expect(txErrorMessage(undefined, "Deploy failed")).toBe("Deploy failed");
  });
});
