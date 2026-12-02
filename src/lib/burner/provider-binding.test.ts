// The built-in wallet signs what was approved: on the network shown, with the
// typed data shown, with the fee limits shown (audit S1, S2, S6).

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mnemonicToAccount } from "viem/accounts";
import { recoverTypedDataAddress, type Hex } from "viem";
import {
  makeProvider,
  setBurnerAccount,
  setBurnerChainForTest,
  signingInProgress,
} from "./connector";
import { approvalDetails } from "./approval-details";

const account = mnemonicToAccount("test test test test test test test test test test test junk");
const TO = "0x1111111111111111111111111111111111111111";

type Asked = { method: string; params: unknown; chainId: number; origin?: string };

function harness(opts: { quick?: boolean } = {}) {
  const asked: Asked[] = [];
  const sent: Array<{ chainId: number; tx: Record<string, unknown> }> = [];
  let answer: (ok: boolean) => void = () => {};
  const provider = makeProvider({
    quick: () => !!opts.quick,
    prepare: async (_a, _chainId, tx) => ({
      ...tx,
      gas: 50_000n,
      maxFeePerGas: 3_000_000_000n,
      maxPriorityFeePerGas: 1_000_000_000n,
      type: "eip1559",
    }),
    send: async (_a, chainId, tx) => {
      sent.push({ chainId, tx });
      return "0xabc" as Hex;
    },
    read: async () => null,
    ask: (method, params, chainId, origin) => {
      asked.push({ method, params, chainId, origin });
      return new Promise<boolean>((resolve) => (answer = resolve));
    },
  });
  return { provider, asked, sent, approve: () => answer(true) };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  setBurnerAccount(account);
  setBurnerChainForTest(1983);
});
afterEach(() => setBurnerAccount(null));

describe("a transaction is signed on the network that was approved", () => {
  it("refuses a network switch while the approval is open, and sends on the approved chain", async () => {
    const h = harness();
    const pending = h.provider.request({
      method: "eth_sendTransaction",
      params: [{ to: TO, value: "0xde0b6b3a7640000" }],
    } as never);
    await tick();
    expect(h.asked[0].chainId).toBe(1983);
    expect(signingInProgress()).toBe(true);
    await expect(
      h.provider.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: "0x7c6" }],
      } as never),
    ).rejects.toMatchObject({ code: -32002 });
    h.approve();
    expect(await pending).toBe("0xabc");
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0].chainId).toBe(1983);
    expect(signingInProgress()).toBe(false);
    // Free to switch once nothing is open.
    await h.provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: "0x7c6" }],
    } as never);
  });

  it("shows the filled-in fee limits that are then signed", async () => {
    const h = harness();
    const pending = h.provider.request({
      method: "eth_sendTransaction",
      params: [{ to: TO, value: "0x1" }],
      origin: "Remix IDE",
    } as never);
    await tick();
    const shown = (h.asked[0].params as Array<Record<string, unknown>>)[0];
    expect(h.asked[0].origin).toBe("Remix IDE");
    const details = approvalDetails("eth_sendTransaction", h.asked[0].params, 1983)!;
    expect(details.gas).toBe("50000");
    expect(details.maxFeePerGas).toBe("3000000000");
    expect(shown.type).toBe("0x2");
    h.approve();
    await pending;
    expect(h.sent[0].tx.gas).toBe(50_000n);
    expect(h.sent[0].tx.maxFeePerGas).toBe(3_000_000_000n);
  });
});

describe("typed data is signed exactly as shown", () => {
  const typed = {
    types: { Hello: [{ name: "text", type: "string" }] },
    primaryType: "Hello",
    domain: { name: "Demo", chainId: 1983 },
    message: { text: "hi" },
  } as const;

  it("signs the payload in params[1], the one the screen showed", async () => {
    const h = harness();
    const pending = h.provider.request({
      method: "eth_signTypedData_v4",
      params: [account.address, JSON.stringify(typed)],
    } as never);
    await tick();
    const details = approvalDetails("eth_signTypedData_v4", h.asked[0].params, 1983)!;
    expect(details.typed?.primaryType).toBe("Hello");
    h.approve();
    const signature = (await pending) as Hex;
    const signer = await recoverTypedDataAddress({ ...typed, signature } as never);
    expect(signer).toBe(account.address);
  });

  it("refuses a decoy layout before anything is shown", async () => {
    const h = harness();
    await expect(
      h.provider.request({
        method: "eth_signTypedData_v4",
        params: [{ ...typed, primaryType: "Hello" }, JSON.stringify(typed)],
      } as never),
    ).rejects.toMatchObject({ code: -32602 });
    expect(h.asked).toHaveLength(0);
  });

  it("refuses typed data for another chain", async () => {
    const h = harness();
    await expect(
      h.provider.request({
        method: "eth_signTypedData_v4",
        params: [account.address, { ...typed, domain: { name: "Demo", chainId: 1990 } }],
      } as never),
    ).rejects.toMatchObject({ code: 4901 });
    expect(h.asked).toHaveLength(0);
  });
});

describe("approval screen reads typed data from params[1] only", () => {
  it("marks a payload it cannot read, and ignores a decoy elsewhere", () => {
    const d = approvalDetails(
      "eth_signTypedData_v4",
      [{ primaryType: "Decoy", message: { a: 1 } }, "not json"],
      1983,
    )!;
    expect(d.typed?.unreadable).toBe(true);
    expect(d.typed?.primaryType).toBeUndefined();
  });
});

describe("an instant wallet stays on test networks", () => {
  it("refuses to sign on QIE Mainnet until it has a password", async () => {
    setBurnerChainForTest(1990);
    const h = harness({ quick: true });
    await expect(
      h.provider.request({ method: "personal_sign", params: ["0x68", account.address] } as never),
    ).rejects.toMatchObject({ code: 4100 });
    expect(h.asked).toHaveLength(0);
  });

  it("signs on QIE Testnet", async () => {
    const h = harness({ quick: true });
    const pending = h.provider.request({
      method: "personal_sign",
      params: ["0x68", account.address],
    } as never);
    await tick();
    h.approve();
    expect(await pending).toMatch(/^0x/);
  });
});

describe("typed data shows every signed field, and only those", () => {
  const permit2 = {
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      PermitDetails: [
        { name: "token", type: "address" },
        { name: "amount", type: "uint160" },
        { name: "expiration", type: "uint48" },
        { name: "nonce", type: "uint48" },
      ],
      PermitSingle: [
        { name: "details", type: "PermitDetails" },
        { name: "spender", type: "address" },
        { name: "sigDeadline", type: "uint256" },
      ],
    },
    primaryType: "PermitSingle",
    domain: { name: "Permit2", chainId: 1983, verifyingContract: TO },
    message: {
      details: {
        token: TO,
        amount: "1461501637330902918203684832716283019655932542975",
        expiration: "1",
        nonce: "0",
      },
      spender: TO,
      sigDeadline: "99999999999",
    },
  };

  it("lists nested fields from the types, with the permit warning", () => {
    const d = approvalDetails(
      "eth_signTypedData_v4",
      [account.address, JSON.stringify(permit2)],
      1983,
    )!;
    const names = d.typed!.fields.map((f) => f.name);
    expect(names).toContain("details.amount");
    expect(names).toContain("details.token");
    expect(names).toContain("sigDeadline");
    expect(d.typed!.risky).toBe(true);
    // Values in full, not cut off.
    expect(d.typed!.fields.find((f) => f.name === "details.amount")!.value).toBe(
      permit2.message.details.amount,
    );
  });

  it("refuses junk keys the signature would ignore (they could bury real fields)", async () => {
    const padded = {
      ...permit2,
      message: {
        ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`note${i}`, "x"])),
        ...permit2.message,
      },
    };
    const h = harness();
    await expect(
      h.provider.request({
        method: "eth_signTypedData_v4",
        params: [account.address, JSON.stringify(padded)],
      } as never),
    ).rejects.toMatchObject({ code: -32602 });
    expect(h.asked).toHaveLength(0);
    const d = approvalDetails(
      "eth_signTypedData_v4",
      [account.address, JSON.stringify(padded)],
      1983,
    )!;
    expect(d.typed!.unreadable).toBe(true);
  });
});
