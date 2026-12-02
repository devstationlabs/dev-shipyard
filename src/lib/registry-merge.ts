// The Projects list: ProjectRegistry's entries merged with this browser's own
// records, and the rule for when "Register on chain" is offered.
//
// A deployment counts as registered when the registry holds its transaction
// hash OR its contract address (an entry made from another browser, or with a
// different tx string, is still the same contract), or when this browser saw
// a registration confirm on chain (the explorer can take a while to index it,
// and offering the button again in that gap is how duplicates were made).

import type { StoredProject } from "./storage";

export interface RegistryEntry {
  contractAddress: string;
  templateId: string;
  projectName: string;
  network: string;
  /** Milliseconds. */
  deployedAt: number;
  txHash: string;
}

export interface MergedProjects {
  deployments: StoredProject[];
  isRegistered: (p: { txHash: string; address?: string; registeredOnChain?: boolean }) => boolean;
}

export function mergeProjects(input: {
  onChain: RegistryEntry[];
  local: StoredProject[];
  chainId: number;
  wallet: string | undefined;
}): MergedProjects {
  const { onChain, local, chainId, wallet } = input;
  const hashes = new Set<string>();
  const contracts = new Set<string>();
  const merged: StoredProject[] = [];
  const localByHash = new Map(local.map((l) => [l.id.toLowerCase(), l]));

  for (const d of onChain) {
    const hash = d.txHash.toLowerCase();
    const contract = d.contractAddress.toLowerCase();
    if (hashes.has(hash) || contracts.has(contract)) continue;
    hashes.add(hash);
    contracts.add(contract);
    // This browser's copy carries what the registry does not (ABI, the
    // compiler input for verifying again, an image): keep it, with the
    // registry's name and time.
    const mine = localByHash.get(hash);
    merged.push({
      ...(mine ?? {}),
      id: d.txHash,
      name: d.projectName,
      templateId: d.templateId,
      templateName: d.templateId === "custom" ? "Custom Solidity" : d.templateId,
      address: d.contractAddress,
      txHash: d.txHash,
      blockNumber: mine?.blockNumber ?? 0,
      deployedAt: d.deployedAt,
      status: mine?.status ?? "DEPLOYED",
      chainId: mine?.chainId ?? chainId,
      constructorArgs: mine?.constructorArgs ?? {},
    });
  }
  for (const l of local) {
    if (hashes.has(l.id.toLowerCase()) || contracts.has(l.address.toLowerCase())) continue;
    // Per-wallet: require a connected wallet, and only show local deployments
    // made by it. Legacy records (no deployer tag) are shown to whoever is
    // connected, since they predate per-wallet scoping.
    if (!wallet) continue;
    if (l.deployer && l.deployer.toLowerCase() !== wallet.toLowerCase()) continue;
    merged.push(l);
  }

  return {
    deployments: merged,
    isRegistered: (p) =>
      !!p.registeredOnChain ||
      hashes.has(p.txHash.toLowerCase()) ||
      (!!p.address && contracts.has(p.address.toLowerCase())),
  };
}
