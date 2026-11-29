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

describe("what the burner shows before signing", () => {
  it("shows a permit's spender and amount even behind padding", () => {
    const typed = {
      domain: {
        name: "USDC",
        chainId: 1990,
        verifyingContract: "0x1111111111111111111111111111111111111111",
      },
      primaryType: "Permit",
      message: {
        padding: "x".repeat(5000),
        owner: "0x2222222222222222222222222222222222222222",
        spender: "0x3333333333333333333333333333333333333333",
        value: "115792089237316195423570985008687907853269984665640564039457584007913129639935",
      },
    };
    const text = describeSigningRequest(
      "eth_signTypedData_v4",
      ["0x2222222222222222222222222222222222222222", typed],
      qieMainnet.id,
    )!;
    expect(text).toContain("spender");
    expect(text).toContain("0x3333333333333333333333333333333333333333");
    expect(text).toContain("Contract: 0x1111111111111111111111111111111111111111");
  });

  it("shows the most a transaction can cost in fees", () => {
    const text = describeSigningRequest(
      "eth_sendTransaction",
      [
        {
          to: "0x1111111111111111111111111111111111111111",
          value: "0x0",
          gas: "0x5208",
          maxFeePerGas: "0xe8d4a51000",
        },
      ],
      qieMainnet.id,
    )!;
    expect(text).toContain("Max network fee");
  });
});
