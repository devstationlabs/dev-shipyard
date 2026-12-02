import { describe, expect, it } from "bun:test";
import { canonicalSigningRequest, chainIdOf } from "./signing-request";

const WALLET = "0x2222222222222222222222222222222222222222";
const OTHER = "0x3333333333333333333333333333333333333333";

const permit = (chainId: unknown = 1983) => ({
  types: {
    EIP712Domain: [{ name: "chainId", type: "uint256" }],
    Permit: [
      { name: "spender", type: "address" },
      { name: "value", type: "uint256" },
    ],
  },
  primaryType: "Permit",
  domain: { name: "Token", chainId },
  message: { spender: OTHER, value: "1000" },
});
const harmless = {
  types: { Hello: [{ name: "text", type: "string" }] },
  primaryType: "Hello",
  domain: { name: "Demo" },
  message: { text: "hi" },
};

describe("canonicalSigningRequest: typed data", () => {
  it("takes exactly [address, typedData] and hands on what it parsed", () => {
    const r = canonicalSigningRequest(
      "eth_signTypedData_v4",
      [WALLET, JSON.stringify(permit())],
      WALLET,
      1983,
    );
    expect(r.method).toBe("eth_signTypedData_v4");
    if (r.method !== "eth_signTypedData_v4") throw new Error();
    expect(r.typed.primaryType).toBe("Permit");
    expect(JSON.parse(r.params[1])).toEqual(r.typed);
  });

  it("refuses a decoy object placed before the real payload", () => {
    // The old screen showed the first object it found; the signer took params[1].
    expect(() =>
      canonicalSigningRequest("eth_signTypedData_v4", [harmless, WALLET, permit()], WALLET, 1983),
    ).toThrow();
    expect(() =>
      canonicalSigningRequest(
        "eth_signTypedData_v4",
        [harmless, JSON.stringify(permit())],
        WALLET,
        1983,
      ),
    ).toThrow();
  });

  it("refuses signing as another address", () => {
    expect(() =>
      canonicalSigningRequest("eth_signTypedData_v4", [OTHER, permit()], WALLET, 1983),
    ).toThrow(/sign as/);
  });

  it("enforces domain.chainId against the network being approved", () => {
    expect(() =>
      canonicalSigningRequest("eth_signTypedData_v4", [WALLET, permit(1990)], WALLET, 1983),
    ).toThrow(/chain 1990/);
    expect(() =>
      canonicalSigningRequest("eth_signTypedData_v4", [WALLET, permit("0x7c6")], WALLET, 1990),
    ).not.toThrow();
    // No chain in the domain: allowed (the message itself says where it applies).
    expect(() =>
      canonicalSigningRequest("eth_signTypedData_v4", [WALLET, harmless], WALLET, 1983),
    ).not.toThrow();
  });

  it("refuses typed data that is not a full EIP-712 object", () => {
    for (const bad of ["not json", "{}", JSON.stringify({ ...harmless, message: undefined }), 5]) {
      expect(() =>
        canonicalSigningRequest("eth_signTypedData_v4", [WALLET, bad], WALLET, 1983),
      ).toThrow();
    }
  });
});

describe("canonicalSigningRequest: transactions and messages", () => {
  it("refuses a transaction from another address or for another chain", () => {
    expect(() =>
      canonicalSigningRequest("eth_sendTransaction", [{ from: OTHER }], WALLET, 1983),
    ).toThrow(/sign as/);
    expect(() =>
      canonicalSigningRequest("eth_sendTransaction", [{ chainId: "0x7c6" }], WALLET, 1983),
    ).toThrow(/chain/);
    expect(
      canonicalSigningRequest(
        "eth_sendTransaction",
        [{ from: WALLET.toUpperCase().replace("0X", "0x"), chainId: "0x7bf" }],
        WALLET,
        1983,
      ).method,
    ).toBe("eth_sendTransaction");
  });

  it("refuses personal_sign as another address", () => {
    expect(() => canonicalSigningRequest("personal_sign", ["0x68", OTHER], WALLET, 1983)).toThrow();
    expect(canonicalSigningRequest("personal_sign", ["0x68", WALLET], WALLET, 1983).params).toEqual(
      ["0x68", WALLET],
    );
  });

  it("reads chain ids in every form", () => {
    expect(chainIdOf(1983)).toBe(1983);
    expect(chainIdOf("1983")).toBe(1983);
    expect(chainIdOf("0x7bf")).toBe(1983);
    expect(chainIdOf("nope")).toBeNull();
  });
});
