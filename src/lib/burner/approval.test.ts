import { afterEach, describe, expect, it } from "bun:test";
import { encodeFunctionData, erc20Abi, maxUint256, parseEther } from "viem";
import { approvalDetails } from "./approval-details";
import {
  askApproval,
  askNetworkSwitch,
  registerApprovalDialog,
  useApprovalQueue,
} from "./approval";
import { devStationMarketplaceAbi } from "@/lib/abis/devStationMarketplace";
import { qieMainnet, qieTestnet } from "../chains";

const ME = "0x1111111111111111111111111111111111111111";
const SPENDER = "0x2222222222222222222222222222222222222222";
const TOKEN = "0x3333333333333333333333333333333333333333";

describe("what the approval screen shows", () => {
  it("a deploy: network, size, no recipient", () => {
    const d = approvalDetails("eth_sendTransaction", [{ data: "0x6080604052" }], qieTestnet.id)!;
    expect(d.kind).toBe("deploy");
    expect(d.network).toMatchObject({ name: "QIE Testnet", testnet: true, symbol: "QIE" });
    expect(d.to).toBeUndefined();
    expect(d.dataBytes).toBe(5);
  });

  it("a plain transfer shows the amount in QIE", () => {
    const d = approvalDetails(
      "eth_sendTransaction",
      [{ to: SPENDER, value: `0x${parseEther("1.5").toString(16)}` }],
      qieMainnet.id,
    )!;
    expect(d.kind).toBe("transfer");
    expect(d.value?.text).toBe("1.5");
    expect(d.network.testnet).toBe(false);
  });

  it("names a known function and its arguments", () => {
    const data = encodeFunctionData({
      abi: devStationMarketplaceAbi,
      functionName: "buy",
      args: [7n],
    });
    const d = approvalDetails("eth_sendTransaction", [{ to: TOKEN, data }], qieMainnet.id)!;
    expect(d.call?.name).toBe("buy");
    expect(d.call?.args[0].value).toBe("7");
  });

  it("flags an unlimited token approval, even on an unknown contract", () => {
    const data = encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [SPENDER, maxUint256],
    });
    const d = approvalDetails("eth_sendTransaction", [{ to: TOKEN, data }], qieMainnet.id)!;
    expect(d.grant).toEqual({ standard: "token", spender: SPENDER, amount: "unlimited" });
  });

  it("keeps an unknown function's selector instead of guessing", () => {
    const d = approvalDetails(
      "eth_sendTransaction",
      [{ to: TOKEN, data: "0xdeadbeef00" }],
      qieMainnet.id,
    )!;
    expect(d.call).toBeUndefined();
    expect(d.selector).toBe("0xdeadbeef");
  });

  it("decodes a readable message, keeps binary as hex", () => {
    const text = approvalDetails("personal_sign", ["0x68656c6c6f", ME], qieMainnet.id)!;
    expect(text.message).toEqual({ text: "hello", readable: true });
    const bin = approvalDetails("personal_sign", ["0x0001", ME], qieMainnet.id)!;
    expect(bin.message?.readable).toBe(false);
  });

  it("puts a permit's spender and amount first", () => {
    const td = {
      types: {
        Permit: [
          { name: "padding", type: "string" },
          { name: "spender", type: "address" },
          { name: "value", type: "uint256" },
        ],
      },
      domain: { name: "Token", chainId: 1990, verifyingContract: TOKEN },
      primaryType: "Permit",
      message: { padding: "x".repeat(50), spender: SPENDER, value: "100" },
    };
    const d = approvalDetails("eth_signTypedData_v4", [ME, JSON.stringify(td)], qieMainnet.id)!;
    expect(d.typed?.fields.slice(0, 2).map((f) => f.name)).toEqual(["spender", "value"]);
    expect(d.typed?.app).toBe("Token");
  });

  it("never calls another chain QIE", () => {
    const d = approvalDetails("eth_sendTransaction", [{ to: TOKEN, value: "0x1" }], 1)!;
    expect(d.network).toMatchObject({ supported: false, testnet: false, symbol: "native token" });
    expect(d.network.name).toContain("Unsupported network");
    expect(
      approvalDetails("eth_sendTransaction", [{ to: TOKEN }], qieMainnet.id)!.network.supported,
    ).toBe(true);
  });

  it("is nothing for read-only methods", () => {
    expect(approvalDetails("eth_call", [], qieMainnet.id)).toBeNull();
  });
});

describe("the approval queue", () => {
  let unregister: (() => void) | null = null;
  afterEach(() => {
    unregister?.();
    unregister = null;
  });

  it("refuses when no dialog is mounted", async () => {
    expect(await askApproval("personal_sign", ["0x00", ME], qieMainnet.id, ME)).toBe(false);
  });

  it("shows one request at a time, each answered separately", async () => {
    unregister = registerApprovalDialog();
    const a = askApproval("personal_sign", ["0x61", ME], qieMainnet.id, ME);
    const b = askApproval("personal_sign", ["0x62", ME], qieMainnet.id, ME);
    expect(useApprovalQueue.getState().current?.details.message?.text).toBe("a");
    useApprovalQueue.getState().answer(true);
    expect(await a).toBe(true);
    expect(useApprovalQueue.getState().current?.details.message?.text).toBe("b");
    useApprovalQueue.getState().answer(false);
    expect(await b).toBe(false);
    expect(useApprovalQueue.getState().current).toBeNull();
  });

  it("refuses what is still open if the dialog goes away", async () => {
    unregister = registerApprovalDialog();
    const a = askApproval("personal_sign", ["0x61", ME], qieMainnet.id, ME);
    unregister();
    unregister = null;
    expect(await a).toBe(false);
  });

  it("asks before switching networks, naming both", async () => {
    expect(await askNetworkSwitch(qieTestnet.id, qieMainnet.id, ME, "QIELend")).toBe(false);
    unregister = registerApprovalDialog();
    const asked = askNetworkSwitch(qieTestnet.id, qieMainnet.id, ME, "QIELend");
    const shown = useApprovalQueue.getState().current!;
    expect(shown.details.kind).toBe("switch-network");
    expect(shown.details.network.name).toBe("QIE Mainnet");
    expect(shown.details.switchFrom?.name).toBe("QIE Testnet");
    expect(shown.origin).toBe("QIELend");
    useApprovalQueue.getState().answer(true);
    expect(await asked).toBe(true);
  });
});
