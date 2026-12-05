import { useCallback } from "react";
import { trackTx, watchTx } from "@/lib/tx-tracker";
import { useQuery } from "@tanstack/react-query";
import { useAccount, useConfig, useWriteContract } from "wagmi";
import { getPublicClient } from "wagmi/actions";
import { contractLabelRegistryAbi } from "@/lib/abis/contractLabelRegistry";
import { labelRegistryAddress, isContractConfigured, ONCHAIN_WRITE_GAS } from "@/lib/contracts";
import { useNetworkPref } from "@/lib/active-chain";
import { getAllLabels } from "@/lib/api/chain.functions";
import { labelRevertMessage } from "@/lib/labels/registry-state";

export interface OnChainLabel {
  address: string;
  name: string;
  category: string;
  description: string;
  submitter: string;
  submittedAt: number;
  /** The registry approved this label. False means a community label:
   *  unverified, written by whoever sent the transaction. */
  approved: boolean;
  autoLabeled: boolean;
  source: "AUTO" | "COMMUNITY" | "VERIFIED";
}

interface SubmitParams {
  contractAddress: `0x${string}`;
  name: string;
  category: string;
  description: string;
}

/** How long a label transaction may take to be mined before giving up. */
const LABEL_RECEIPT_TIMEOUT_MS = 120_000;

// On-chain ContractLabelRegistry write access. When the registry isn't
// deployed on the selected chain, submitLabel resolves false.
export function useContractLabels() {
  const { writeContractAsync } = useWriteContract();
  const { address: account } = useAccount();
  const config = useConfig();
  const selectedChainId = useNetworkPref((s) => s.preferredChainId);
  const registry = labelRegistryAddress(selectedChainId);
  const onChain = isContractConfigured(registry);

  // Deliberately does NOT call the contract's own getLabeledContracts(): that
  // view returns a single global array with no size cap, so it's a
  // gas-griefing DoS vector for anyone who submits enough unique-address
  // labels (see contracts/ContractLabelRegistry.sol).
  /**
   * Submit a COMMUNITY label from the connected wallet, and resolve only once
   * it is mined: true when it landed, false when there is no registry here.
   *
   * Always autoLabeled=false. On Mainnet only the registry's autoLabeler
   * (DevStation's deployer key) may submit a pre-approved label: the same
   * call from anyone else reverts, which is how labelling from the deploy
   * flow used to fail while the UI said it worked.
   *
   * The call is simulated first, so a label the registry would refuse (one
   * already set by another wallet, say) is explained here and never reaches
   * the wallet as a prompt that is bound to fail. A mined transaction that
   * reverted anyway throws.
   */
  const submitLabel = useCallback(
    async (p: SubmitParams): Promise<boolean> => {
      if (!onChain) return false;
      if (!account) throw new Error("Connect a wallet first.");
      const client = getPublicClient(config, { chainId: selectedChainId as 1983 | 1990 });
      if (!client) throw new Error("No RPC client for this network.");
      const args = [p.contractAddress, p.name, p.category, p.description, false] as const;
      try {
        await client.simulateContract({
          account,
          address: registry,
          abi: contractLabelRegistryAbi,
          functionName: "submitLabel",
          args,
        });
      } catch (e) {
        throw new Error(labelRevertMessage(e));
      }
      // Target the selected chain explicitly so the write can't land on the
      // wrong network, and pin an explicit gas limit (QIE's estimator lowballs
      // storage writes, which would otherwise run out of gas).
      const hash = await writeContractAsync({
        address: registry,
        abi: contractLabelRegistryAbi,
        functionName: "submitLabel",
        args,
        chainId: selectedChainId,
        gas: ONCHAIN_WRITE_GAS,
      });
      void trackTx({
        hash,
        chainId: selectedChainId,
        kind: "label",
        title: `Name ${p.name} in the explorer`,
        origin: "labels",
        from: account,
      });
      // This call reports its own outcome; the tracker is the fallback.
      const unwatch = watchTx(hash);
      const receipt = await client
        .waitForTransactionReceipt({
          hash,
          timeout: LABEL_RECEIPT_TIMEOUT_MS,
        })
        .finally(() => setTimeout(unwatch, 1_000));
      if (receipt.status !== "success") {
        throw new Error(`The label transaction reverted on chain (${hash.slice(0, 10)}…).`);
      }
      return true;
    },
    [account, config, onChain, registry, writeContractAsync, selectedChainId],
  );

  return { onChain, submitLabel };
}

// Full label list for the Label Registry page, from getAllLabels: read from
// the registry itself where it answers (Mainnet), rebuilt from its
// transactions where its string views revert (Testnet).
export function useAllLabels(opts?: { refetchInterval?: number }): {
  labels: OnChainLabel[];
  onChain: boolean;
  /** True once the labels have loaded, failed, or there is no registry. */
  settled: boolean;
  /** The list may be incomplete (explorer cap, or the registry did not answer). */
  partial: boolean;
  error: string | null;
  refetch: () => void;
} {
  const selectedChainId = useNetworkPref((s) => s.preferredChainId);
  const registry = labelRegistryAddress(selectedChainId);
  const onChain = isContractConfigured(registry);

  const { data, refetch, isError } = useQuery({
    queryKey: ["all-labels", selectedChainId, registry],
    queryFn: () => getAllLabels({ data: { chainId: selectedChainId, registry } }),
    enabled: onChain,
    refetchInterval: opts?.refetchInterval,
    staleTime: 15_000,
  });

  const labels: OnChainLabel[] = (data?.labels ?? []).map((l) => ({
    address: l.address,
    name: l.name,
    category: l.category,
    description: l.description,
    submitter: l.submitter,
    submittedAt: l.timestamp * 1000,
    approved: l.approved,
    autoLabeled: l.autoLabeled,
    // AUTO: pre-approved by DevStation's labeler. VERIFIED: a community label
    // the registry owner approved. COMMUNITY: unverified.
    source: l.approved ? (l.autoLabeled ? "AUTO" : "VERIFIED") : "COMMUNITY",
  }));

  return {
    labels,
    onChain,
    settled: !onChain || data !== undefined || isError,
    partial: !!data?.partial,
    error: isError
      ? "The label registry could not be read."
      : data && "error" in data
        ? (data.error ?? null)
        : null,
    refetch: () => void refetch(),
  };
}

/** A label lookup that also says whether the registry has answered yet, so a
 *  caller can wait before falling back to something more expensive. `approved`
 *  is false for a community label, which must never be shown as a contract's
 *  identity (see TxApprovalDialog). */
export function useLabelLookup(address: string | undefined): {
  name: string | null;
  approved: boolean;
  settled: boolean;
} {
  const { labels, settled } = useAllLabels();
  if (!address) return { name: null, approved: false, settled };
  const a = address.toLowerCase();
  const hit = labels.find((l) => l.address.toLowerCase() === a);
  return { name: hit?.name ?? null, approved: !!hit?.approved, settled };
}

/** The label at this address with its trust, or null. */
export function useLabel(address: string | undefined): OnChainLabel | null {
  const { labels } = useAllLabels();
  if (!address) return null;
  const a = address.toLowerCase();
  return labels.find((l) => l.address.toLowerCase() === a) ?? null;
}
