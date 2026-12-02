import { describe, expect, it } from "bun:test";
import { sendRegistryWrite, type RegistryWriteDeps } from "./registry-write";

const REGISTRY = "0xdfe2f883bab871fe128eedc05c954cf069e67302";
const HASH = `0x${"ab".repeat(32)}` as const;

function deps(patch: Partial<RegistryWriteDeps> = {}) {
  const log: string[] = [];
  let walletChain: number | undefined = 1990;
  const d: RegistryWriteDeps = {
    chainId: 1990,
    address: REGISTRY,
    what: "The template registry",
    networkName: "QIE Mainnet",
    account: "0x1111111111111111111111111111111111111111",
    getCode: async () => {
      log.push("getCode");
      return "0x6080";
    },
    walletChainId: () => walletChain,
    switchChain: async (id) => {
      log.push(`switch:${id}`);
      walletChain = id;
    },
    send: async (id) => {
      log.push(`send:${id}`);
      return HASH;
    },
    waitForReceipt: async () => {
      log.push("receipt");
      return { status: "success", blockNumber: 7n };
    },
    ...patch,
  };
  return {
    d,
    log,
    setWallet: (id: number | undefined) => {
      walletChain = id;
    },
  };
}

describe("TemplateRegistry writes", () => {
  it("sends on the page's network and resolves only after a successful receipt", async () => {
    const { d, log } = deps();
    expect(await sendRegistryWrite(d)).toBe(HASH);
    expect(log).toEqual(["getCode", "send:1990", "receipt"]);
  });

  it("switches the wallet first when it is on another network", async () => {
    const { d, log, setWallet } = deps();
    setWallet(1983);
    await sendRegistryWrite(d);
    expect(log).toEqual(["getCode", "switch:1990", "send:1990", "receipt"]);
  });

  it("refuses when the wallet is still elsewhere after the switch", async () => {
    const { d, log, setWallet } = deps({ switchChain: async () => undefined });
    setWallet(1983);
    await expect(sendRegistryWrite(d)).rejects.toThrow("Switch your wallet to QIE Mainnet");
    expect(log).not.toContain("send:1990");
  });

  it("refuses on a network where the registry has no code", async () => {
    const { d, log } = deps({
      chainId: 1983,
      networkName: "QIE Testnet",
      getCode: async () => "0x",
    });
    await expect(sendRegistryWrite(d)).rejects.toThrow("not deployed on QIE Testnet");
    expect(log).toEqual([]);
    const none = deps({ address: "" });
    await expect(sendRegistryWrite(none.d)).rejects.toThrow("not on QIE Mainnet");
  });

  it("a reverted receipt is an error, not a success", async () => {
    const { d } = deps({ waitForReceipt: async () => ({ status: "reverted", blockNumber: 9n }) });
    await expect(sendRegistryWrite(d)).rejects.toThrow("reverted on chain (block 9)");
  });

  it("needs a wallet", async () => {
    const { d } = deps({ account: undefined });
    await expect(sendRegistryWrite(d)).rejects.toThrow("Connect a wallet");
  });
});
