import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount, useConfig, useWriteContract } from "wagmi";
import { getPublicClient } from "wagmi/actions";
import { projectRegistryAbi } from "@/lib/abis/projectRegistry";
import { projectRegistryAddress, isContractConfigured, ONCHAIN_WRITE_GAS } from "@/lib/contracts";
import { useNetworkPref } from "@/lib/active-chain";
import { getEcosystemStats, getCombinedEcosystemStats } from "@/lib/api/chain.functions";
import { getRegistryDeployments } from "@/lib/api/profile.functions";
import { SUPPORTED_CHAINS } from "@/lib/chains";
import { mergeProjects } from "@/lib/registry-merge";
import { useProjects } from "@/lib/data/projects";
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
  const config = useConfig();
  const { writeContractAsync } = useWriteContract();
  const selectedChainId = useNetworkPref((s) => s.preferredChainId);
  const registry = projectRegistryAddress(selectedChainId);
  const onChain = isContractConfigured(registry);
  // Bumped when this browser changes its local records, so the merged list
  // below is recomputed.
  const [localVersion, setLocalVersion] = useState(0);

  // Read on the server, which asks the contract and, when the contract cannot
  // answer (the testnet registry's getDeployments always reverts on QIE: see
  // registry-history.ts), rebuilds the list from the wallet's
  // recordDeployment transactions.
  const { data: registryRead, refetch } = useQuery({
    queryKey: ["registry-deployments", selectedChainId, address?.toLowerCase()],
    enabled: onChain && !!address,
    staleTime: 30_000,
    queryFn: () =>
      getRegistryDeployments({ data: { chainId: selectedChainId, address: address! } }),
  });

  /** Sends recordDeployment on the deployment's own chain and waits for it to
   *  be mined. Throws if it reverted, so nobody is told "Recorded" for a
   *  record that is not there. */
  const sendRegistration = useCallback(
    async (p: {
      contractAddress: string;
      templateId: string;
      projectName: string;
      network: string;
      txHash: string;
      chainId: number;
    }) => {
      const targetRegistry = projectRegistryAddress(p.chainId);
      if (!isContractConfigured(targetRegistry)) {
        throw new Error("ProjectRegistry is not deployed on this contract's network.");
      }
      // The registry of the chain the contract is on: registry addresses
      // differ per chain, and the selected network's address on another chain
      // is usually an address with no code, where the call "succeeds" and
      // records nothing. An explicit gas limit, because QIE's eth_estimateGas
      // lowballs storage-writing calls (~24k for a call that needs ~275k).
      const hash = await writeContractAsync({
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
        chainId: p.chainId,
        gas: ONCHAIN_WRITE_GAS,
      });
      const client = getPublicClient(config, { chainId: p.chainId });
      if (!client) throw new Error("No connection to this contract's network.");
      const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
      if (receipt.status !== "success") {
        throw new Error("The registry transaction reverted; nothing was recorded.");
      }
      // Remembered locally: the explorer may take a while to index it, and
      // offering "Register on chain" again in that gap made duplicates.
      const projects = storage.loadProjects();
      const updated = projects.map((x) =>
        x.id.toLowerCase() === p.txHash.toLowerCase() ? { ...x, registeredOnChain: true } : x,
      );
      storage.saveProjects(updated);
      // The Projects page's store reads the same records: reload it, or its
      // next save would write back the copy without the flag.
      useProjects.getState().hydrate();
      setLocalVersion((v) => v + 1);
      void refetch();
    },
    [config, refetch, writeContractAsync],
  );

  /** Saves a new deployment locally, then records it in ProjectRegistry.
   *  Resolves true once the registry record is mined, false when there is no
   *  registry on the deployment's chain; throws if the record failed. */
  const recordDeployment = useCallback(
    async (p: RecordParams): Promise<boolean> => {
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
      useProjects.getState().hydrate();
      setLocalVersion((v) => v + 1);

      const targetChain = p.chainId ?? selectedChainId;
      if (!isContractConfigured(projectRegistryAddress(targetChain))) return false;
      await sendRegistration({ ...p, chainId: targetChain });
      return true;
    },
    [address, selectedChainId, sendRegistration],
  );

  // On-chain entries first, then this browser's records, one row per contract.
  const { deployments, isRegistered: registered } = useMemo(
    () =>
      mergeProjects({
        onChain: registryRead?.available ? registryRead.deployments : [],
        local: storage.loadProjects(),
        chainId: selectedChainId,
        wallet: address,
      }),
    // localVersion: recompute after this browser's records change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [registryRead, selectedChainId, address, localVersion],
  );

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
      if (registered({ txHash: p.txHash, address: p.contractAddress })) {
        throw new Error("This contract is already recorded in ProjectRegistry.");
      }
      await sendRegistration({ ...p, chainId: p.chainId ?? selectedChainId });
    },
    [registered, selectedChainId, sendRegistration],
  );

  /** Whether a deployment is already linked on chain: by tx hash, by contract
   *  address, or because this browser saw its registration confirm. */
  const isRegistered = (p: { txHash: string; address?: string; registeredOnChain?: boolean }) =>
    registered(p);

  return {
    deployments,
    recordDeployment,
    registerOnChain,
    isRegistered,
    onChain,
    /** False when neither the registry nor the explorer answered. */
    registryReachable: !registryRead || registryRead.available,
  };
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
