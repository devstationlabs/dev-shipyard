import { describe, expect, it } from "bun:test";
import { mergeProjects, type RegistryEntry } from "./registry-merge";
import type { StoredProject } from "./storage";

const WALLET = "0x1111111111111111111111111111111111111111";
const C1 = "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const C2 = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

const entry = (contract: string, tx: string, name = "Counter"): RegistryEntry => ({
  contractAddress: contract,
  templateId: "custom",
  projectName: name,
  network: "QIE Testnet",
  deployedAt: 1000,
  txHash: tx,
});

const local = (
  contract: string,
  tx: string,
  extra: Partial<StoredProject> = {},
): StoredProject => ({
  id: tx,
  name: "Local",
  templateId: "custom",
  templateName: "Custom Solidity",
  address: contract,
  txHash: tx,
  blockNumber: 0,
  deployedAt: 5,
  status: "DEPLOYED",
  constructorArgs: {},
  deployer: WALLET,
  ...extra,
});

describe("mergeProjects", () => {
  it("shows each contract once, registry first, keeping the local ABI", () => {
    const { deployments } = mergeProjects({
      onChain: [entry(C1, "0xT1"), entry(C1.toLowerCase(), "0xT1-again")],
      local: [local(C1, "0xt1", { abi: [{ type: "function" }] }), local(C2, "0xT2")],
      chainId: 1983,
      wallet: WALLET,
    });
    expect(deployments.map((d) => d.address)).toEqual([C1, C2]);
    expect(deployments[0].name).toBe("Counter");
    expect(deployments[0].abi).toEqual([{ type: "function" }]);
  });

  it("counts a contract as registered by its address, not only its tx hash", () => {
    const { isRegistered } = mergeProjects({
      onChain: [entry(C1, "0xregistered-from-elsewhere")],
      local: [],
      chainId: 1983,
      wallet: WALLET,
    });
    expect(isRegistered({ txHash: "0xother", address: C1.toLowerCase() })).toBe(true);
    expect(isRegistered({ txHash: "0xother", address: C2 })).toBe(false);
  });

  it("trusts a registration this browser saw confirm, before the explorer indexes it", () => {
    const { isRegistered } = mergeProjects({
      onChain: [],
      local: [],
      chainId: 1983,
      wallet: WALLET,
    });
    expect(isRegistered({ txHash: "0x1", address: C2, registeredOnChain: true })).toBe(true);
  });

  it("only shows local records made by the connected wallet", () => {
    const other = local(C2, "0xT2", { deployer: "0x9999999999999999999999999999999999999999" });
    expect(
      mergeProjects({ onChain: [], local: [other], chainId: 1983, wallet: WALLET }).deployments,
    ).toEqual([]);
    expect(
      mergeProjects({ onChain: [], local: [local(C2, "0xT2")], chainId: 1983, wallet: undefined })
        .deployments,
    ).toEqual([]);
  });
});
