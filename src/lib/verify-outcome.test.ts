import { describe, expect, it } from "bun:test";
import { classifyRejection, rejectionMessage } from "./verify-outcome";

describe("classifyRejection", () => {
  it("recognises an address the explorer has not indexed yet", () => {
    expect(classifyRejection(404, "")).toBe("not_indexed");
    expect(classifyRejection(400, "Address is not a smart-contract")).toBe("not_indexed");
  });

  it("treats a bytecode or compile mismatch as final", () => {
    expect(classifyRejection(422, "Bytecode does not match")).toBe("mismatch");
    expect(classifyRejection(400, "Compilation error: ParserError")).toBe("mismatch");
    expect(classifyRejection(400, "Invalid compiler version")).toBe("mismatch");
    expect(classifyRejection(422, "Compiler version not found")).toBe("mismatch");
  });

  it("leaves outages and rate limits retryable", () => {
    expect(classifyRejection(503, "Bad gateway")).toBe("transient");
    expect(classifyRejection(429, "Too many requests")).toBe("transient");
    expect(classifyRejection(0, "The operation timed out")).toBe("transient");
  });
});

describe("rejectionMessage", () => {
  it("says what to do next", () => {
    expect(rejectionMessage("not_indexed", "the QIE Testnet explorer", "")).toContain(
      "hasn't indexed this contract yet",
    );
    expect(rejectionMessage("mismatch", "X", "Bytecode does not match.")).toContain(
      "could not match this source to the deployed bytecode: Bytecode does not match",
    );
    expect(rejectionMessage("transient", "X", "")).toContain("You can retry");
  });
});
