import { describe, expect, it } from "bun:test";
import { stringToHex } from "viem";
import { confirmSigningRequest, describeSigningRequest } from "./connector";
import { qieMainnet } from "../chains";

const TO = "0x1111111111111111111111111111111111111111";

describe("burner signing confirmation", () => {
  it("never prompts for read-only RPC", () => {
    for (const m of [
      "eth_chainId",
      "eth_accounts",
      "eth_call",
      "eth_getBalance",
      "eth_estimateGas",
    ]) {
      expect(describeSigningRequest(m, [], qieMainnet.id)).toBeNull();
      let asked = false;
      expect(
        confirmSigningRequest(m, [], qieMainnet.id, () => {
          asked = true;
          return false;
        }),
      ).toBe(true);
      expect(asked).toBe(false);
    }
  });

  it("shows the recipient, value and network for a transaction", () => {
    const text = describeSigningRequest(
      "eth_sendTransaction",
      [{ to: TO, value: "0xde0b6b3a7640000", data: "0xabcdef" }],
      qieMainnet.id,
    )!;
    expect(text).toContain(qieMainnet.name);
    expect(text).toContain(`To: ${TO}`);
    expect(text).toContain(`Value: 1 ${qieMainnet.nativeCurrency.symbol}`);
    expect(text).toContain("Data: 3 bytes");
  });

  it("labels a contract deployment", () => {
    const text = describeSigningRequest("eth_sendTransaction", [{ data: "0x60" }], qieMainnet.id)!;
    expect(text).toContain("new contract deployment");
  });

  it("shows a personal_sign message as text when readable", () => {
    const text = describeSigningRequest(
      "personal_sign",
      [stringToHex("Sign in to DevStation"), TO],
      qieMainnet.id,
    )!;
    expect(text).toContain("Sign in to DevStation");
  });

  it("summarises typed data", () => {
    const td = {
      domain: { name: "Permit2" },
      primaryType: "PermitSingle",
      message: { amount: "1" },
    };
    for (const m of ["eth_signTypedData_v4", "eth_signTypedData_v3"]) {
      const text = describeSigningRequest(m, [TO, JSON.stringify(td)], qieMainnet.id)!;
      expect(text).toContain("Permit2");
      expect(text).toContain("PermitSingle");
    }
  });

  it("the user's answer decides every signing method", () => {
    for (const m of ["eth_sendTransaction", "personal_sign", "eth_signTypedData_v4"]) {
      expect(confirmSigningRequest(m, [{}], qieMainnet.id, () => false)).toBe(false);
      expect(confirmSigningRequest(m, [{}], qieMainnet.id, () => true)).toBe(true);
    }
  });

  it("refuses when there is no window to ask in", () => {
    // Other test files install a global window; take it away for this check.
    const g = globalThis as { window?: unknown };
    const saved = g.window;
    delete g.window;
    try {
      expect(confirmSigningRequest("personal_sign", ["0x00"], qieMainnet.id)).toBe(false);
    } finally {
      if (saved !== undefined) g.window = saved;
    }
  });
});
