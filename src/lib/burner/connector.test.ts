import { describe, expect, it } from "bun:test";
import { confirmSigningRequest, toViemTransaction } from "./connector";
import { qieMainnet } from "../chains";

describe("burner signing confirmation", () => {
  it("never prompts for read-only RPC", async () => {
    for (const m of [
      "eth_chainId",
      "eth_accounts",
      "eth_call",
      "eth_getBalance",
      "eth_estimateGas",
    ]) {
      let asked = false;
      expect(
        await confirmSigningRequest(m, [], qieMainnet.id, () => {
          asked = true;
          return false;
        }),
      ).toBe(true);
      expect(asked).toBe(false);
    }
  });

  it("the user's answer decides every signing method", async () => {
    for (const m of ["eth_sendTransaction", "personal_sign", "eth_signTypedData_v4"]) {
      expect(await confirmSigningRequest(m, [{}], qieMainnet.id, () => false)).toBe(false);
      expect(await confirmSigningRequest(m, [{}], qieMainnet.id, async () => true)).toBe(true);
    }
  });

  it("refuses when no approval screen is mounted to ask on", async () => {
    // Never the browser's confirm(): with no DevStation dialog, no signature.
    expect(await confirmSigningRequest("personal_sign", ["0x00"], qieMainnet.id)).toBe(false);
  });
});

describe("toViemTransaction", () => {
  it("reads a JSON-RPC EIP-1559 request (as Remix and ethers send it)", () => {
    expect(
      toViemTransaction({
        from: "0x258D9c4c3D15c6404fD9181129e0fB5E0302EC4e",
        data: "0x6080",
        gas: "0x1e92b",
        type: "0x2",
        value: "0x0",
        maxFeePerGas: "0x3b9aca00",
        maxPriorityFeePerGas: "0x1",
      }),
    ).toEqual({
      data: "0x6080",
      gas: 125227n,
      type: "eip1559",
      value: 0n,
      maxFeePerGas: 1000000000n,
      maxPriorityFeePerGas: 1n,
    });
  });

  it("reads a legacy request", () => {
    expect(
      toViemTransaction({
        to: "0x1111111111111111111111111111111111111111",
        gasPrice: "0x10",
        nonce: "0x3",
      }),
    ).toEqual({ to: "0x1111111111111111111111111111111111111111", gasPrice: 16n, nonce: 3 });
  });

  it("infers EIP-1559 from its fee fields when no type is given", () => {
    expect(toViemTransaction({ maxFeePerGas: "0x2" }).type).toBe("eip1559");
  });
});
