import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount, useReadContract, useWriteContract } from "wagmi";
import { projectRegistryAbi } from "@/lib/abis/projectRegistry";
import { projectRegistryAddress, isContractConfigured, ONCHAIN_WRITE_GAS } from "@/lib/contracts";
import { useNetworkPref } from "@/lib/active-chain";
import { getEcosystemStats, getCombinedEcosystemStats } from "@/lib/api/chain.functions";
import { SUPPORTED_CHAINS } from "@/lib/chains";
import { storage, type StoredProject } from "@/lib/storage";

interface RecordParams {
  contractAddress: `0x${string}`;
  templateId: string;
  templateName?: string;
  projectName: string;
  network: string;
  txHash: string;
  chainId: number;
  imageUrl?: string;
  abi?: unknown[];
  // Source-verification metadata, persisted so Projects can (re)verify later.
  standardJsonInput?: string;
  qualifiedName?: string;
  compilerVersion?: string;
  constructorArgsEncoded?: string;
}

// On-chain ProjectRegistry access. When the registry is deployed (address set),
// reads come from chain and recordDeployment writes a tx; otherwise everything
// falls back to localStorage so the UI keeps working pre-deploy.
export function useProjectRegistry() {
  const { address } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const selectedChainId = useNetworkPref((s) => s.preferredChainId);
  const registry = projectRegistryAddress(selectedChainId);
  const onChain = isContractConfigured(registry);

  const { data: chainDeployments, refetch } = useReadContract({
    address: registry,
    abi: projectRegistryAbi,
    functionName: "getDeployments",
    args: address ? [address] : undefined,
    chainId: selectedChainId,
    query: { enabled: onChain && !!address },
  });

  const recordDeployment = useCallback(
    async (p: RecordParams) => {
      // Always mirror locally for instant UI feedback.
      const local: StoredProject = {
        id: p.txHash,
        name: p.projectName,
        templateId: p.templateId,
        templateName:
          p.templateName ?? (p.templateId === "custom" ? "Custom Solidity" : p.templateId),
        address: p.contractAddress,
        txHash: p.txHash,
        blockNumber: 0,
        deployedAt: Date.now(),
        // Deployed is a fact; verified is something the explorer has to
        // confirm. The Projects page asks it (see useVerifiedProjects).
        status: "DEPLOYED",
        constructorArgs: {},
        chainId: p.chainId,
        imageUrl: p.imageUrl || undefined,
        abi: p.abi,
        deployer: address?.toLowerCase(),
        standardJsonInput: p.standardJsonInput,
        qualifiedName: p.qualifiedName,
        compilerVersion: p.compilerVersion,
        constructorArgsEncoded: p.constructorArgsEncoded,
      };
      const existing = storage.loadProjects().filter((x) => x.id !== local.id);
      storage.saveProjects([local, ...existing]);

      const targetChain = p.chainId ?? selectedChainId;
      const targetRegistry = projectRegistryAddress(targetChain);
      if (!isContractConfigured(targetRegistry)) return;
      // Link the deployment to DevStation's onchain ProjectRegistry. Target the
      // deployment's chain explicitly so it can't land on the wrong network, and
      // pin an explicit gas limit: QIE's eth_estimateGas lowballs storage-writing
      // calls (~24k for a call that needs ~275k), which silently ran the write
      // out of gas. The chain's gas price is a few wei, so a high cap is free.
      // The registry of the chain the contract is on: registry addresses
      // differ per chain, and the selected network's address on another chain
      // is usually an address with no code, where the call "succeeds" and
      // records nothing.
      await writeContractAsync({
        address: targetRegistry,
        abi: projectRegistryAbi,
        functionName: "recordDeployment",
        args: [p.contractAddress, p.templateId, p.projectName, p.network, p.txHash],
        chainId: targetChain,
        gas: ONCHAIN_WRITE_GAS,
      });
      refetch();
    },
    [writeContractAsync, refetch, selectedChainId, address],
  );

  // Merge on-chain + local, dedupe by txHash (on-chain wins).
  const onChainList =
    (chainDeployments as
      | ReadonlyArray<{
          contractAddress: string;
          templateId: string;
          projectName: string;
          network: string;
          deployedAt: bigint;
          txHash: string;
        }>
      | undefined) ?? [];
  const merged: StoredProject[] = [];
  const registeredHashes = new Set<string>();
  for (const d of onChainList) {
    if (registeredHashes.has(d.txHash)) continue;
    registeredHashes.add(d.txHash);
    merged.push({
      id: d.txHash,
      name: d.projectName,
      templateId: d.templateId,
      templateName: d.templateId === "custom" ? "Custom Solidity" : d.templateId,
      address: d.contractAddress,
      txHash: d.txHash,
      blockNumber: 0,
      deployedAt: Number(d.deployedAt) * 1000,
      status: "DEPLOYED",
      chainId: selectedChainId,
      constructorArgs: {},
    });
  }
  for (const l of storage.loadProjects()) {
    if (registeredHashes.has(l.id)) continue;
    // Per-wallet: require a connected wallet, and only show local deployments
    // made by it. Legacy records (no deployer tag) are shown to whoever is
    // connected, since they predate per-wallet scoping. Onchain entries above
    // are already scoped to `address` by getDeployments.
    if (!address) continue;
    if (l.deployer && l.deployer.toLowerCase() !== address.toLowerCase()) continue;
    merged.push(l);
  }

  // Back-fill: link an existing (local-only) deployment to the onchain registry.
  const registerOnChain = useCallback(
    async (p: {
      contractAddress: string;
      templateId: string;
      projectName: string;
      network: string;
      txHash: string;
      chainId?: number;
    }) => {
      const targetChain = p.chainId ?? selectedChainId;
      const targetRegistry = projectRegistryAddress(targetChain);
      if (!isContractConfigured(targetRegistry)) {
        throw new Error("ProjectRegistry is not deployed on this contract's network.");
      }
      await writeContractAsync({
        address: targetRegistry,
        abi: projectRegistryAbi,
        functionName: "recordDeployment",
        args: [
          p.contractAddress as `0x${string}`,
          p.templateId,
          p.projectName,
          p.network,
          p.txHash,
        ],
        chainId: targetChain,
        gas: ONCHAIN_WRITE_GAS,
      });
      refetch();
    },
    [writeContractAsync, refetch, selectedChainId],
  );

  // Whether a deployment (by txHash) is already linked on-chain.
  const isRegistered = (txHash: string) => registeredHashes.has(txHash);

  return { deployments: merged, recordDeployment, registerOnChain, isRegistered, onChain };
}

// App-wide deployment stats for the Overview, read from the onchain registry:
//  - totalContracts: the ProjectRegistry totalDeployments counter
//  - totalUsers:     distinct wallets that recorded a deployment, counted from
//    the registry's successful recordDeployment txs (see getEcosystemStats).
export function useGlobalDeployStats() {
  const selectedChainId = useNetworkPref((s) => s.preferredChainId);
  const registry = projectRegistryAddress(selectedChainId);
  const onChain = isContractConfigured(registry);

  const { data } = useQuery({
    queryKey: ["ecosystem-stats", selectedChainId, registry],
    queryFn: () => getEcosystemStats({ data: { chainId: selectedChainId, registry } }),
    enabled: onChain,
    refetchInterval: 30_000,
    staleTime: 20_000,
  });

  return {
    onChain,
    totalDeployments: data ? data.totalContracts : null,
    uniqueDeployers: data ? data.totalUsers : 0,
  };
}

// Universal ecosystem stats across every supported chain combined: total
// contracts is the sum of each chain's counter; total users is the union of
// deployer wallets (a wallet active on multiple chains counts once). Used by
// the Overview, Activity, and landing page so they show one ecosystem-wide
// figure rather than a per-chain number. Chains with no configured registry
// are dropped; if none are configured, onChain is false and the UI falls back.
export function useCombinedDeployStats() {
  const chains = SUPPORTED_CHAINS.map((c) => c.id)
    .map((chainId) => ({ chainId, registry: projectRegistryAddress(chainId) }))
    .filter((c) => isContractConfigured(c.registry));
  const onChain = chains.length > 0;

  const { data, isLoading, isError, isFetching, dataUpdatedAt, refetch } = useQuery({
    queryKey: [
      "combined-ecosystem-stats",
      chains.map((c) => `${c.chainId}:${c.registry}`).join(","),
    ],
    queryFn: () => getCombinedEcosystemStats({ data: { chains } }),
    enabled: onChain,
    refetchInterval: 30_000,
    staleTime: 20_000,
  });

  return {
    onChain,
    totalDeployments: data ? data.totalContracts : null,
    uniqueDeployers: data ? data.totalUsers : 0,
    /** Per-chain answers; null fields could not be read. */
    chains: data?.chains ?? [],
    complete: data?.complete ?? false,
    loading: onChain && isLoading,
    error: isError,
    fetching: isFetching,
    updatedAt: dataUpdatedAt,
    refetch,
  };
}
