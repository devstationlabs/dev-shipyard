import { useCallback, useState } from "react";
import {
  submitVerification,
  submitStandardJsonVerification,
  getVerificationStatus,
  getIsContractIndexed,
} from "@/lib/api/verify.functions";
import { DEFAULT_EVM_VERSION } from "@/lib/compiler";
import { CHAIN_CONFIG } from "@/lib/chains";
import { rejectionMessage } from "@/lib/verify-outcome";

export type VerifyState = "idle" | "submitting" | "pending" | "verified" | "failed";

export interface VerifyParams {
  chainId: number;
  address: `0x${string}`;
  contractName: string;
  sourceCode: string;
  compilerVersion: string; // short, e.g. "0.8.20"
  optimization?: boolean;
  optimizationRuns?: number;
  licenseType?: string;
  /** Target EVM version the source was compiled for. Defaults to the
   *  in-browser compiler's pinned "shanghai"; callers verifying a contract
   *  built elsewhere (Hardhat/Foundry default to cancun) must pass theirs. */
  evmVersion?: string;
  // When present, verify via the robust standard-input path (handles multi-file
  // contracts, e.g. OpenZeppelin imports). Falls back to flattened-code source
  // when absent (single self-contained file only).
  standardJsonInput?: string;
  qualifiedContractName?: string; // "File.sol:Name"
  constructorArgs?: `0x${string}`;
}

const POLL_MS = 4000;
const MAX_POLLS = 30; // ~2 minutes

/** "the QIE Testnet explorer": the chain's OWN explorer, by name. Both
 *  networks run Blockscout; naming the right one tells the user exactly where
 *  their contract was verified.
 *  Looked up directly rather than via chainConfig(), whose QIE Mainnet
 *  fallback would mislabel an unknown chain. */
export function explorerName(chainId: number): string {
  const cfg = CHAIN_CONFIG[chainId as keyof typeof CHAIN_CONFIG];
  return cfg ? `the ${cfg.name} explorer` : "the block explorer";
}

// Submit a contract to the chain's explorer for source verification, then poll
// until it reports verified (or times out). Stateless across contracts: pass the
// target each call; the returned `state`/`message` track the latest run.
export function useVerifyContract() {
  const [state, setState] = useState<VerifyState>("idle");
  const [message, setMessage] = useState<string>("");

  const verify = useCallback(async (p: VerifyParams): Promise<boolean> => {
    const explorer = explorerName(p.chainId);
    setState("submitting");
    setMessage(`Submitting source to ${explorer}…`);

    // Every step below is a server call that can throw (network drop, server
    // error, explorer down). Uncaught, the state would stay "submitting" and
    // the spinner would run forever with no way to retry; callers fire this
    // without awaiting, so the catch has to live here.
    try {
      // Already verified? Skip submission.
      const pre = await getVerificationStatus({ data: { chainId: p.chainId, address: p.address } });
      if (pre.verified) {
        setState("verified");
        setMessage(`Already verified on ${explorer}.`);
        return true;
      }

      // Wait for the explorer to index the freshly-deployed address. Submitting
      // too early returns 404 "Address is not a smart-contract": the explorer's
      // indexer lags the chain by a few seconds after the creation tx mines.
      // Submitting anyway after the wait used to get a 404 back, shown as a
      // failure of the source; it is only the explorer being behind.
      let indexed = false;
      for (let i = 0; i < 15 && !indexed; i++) {
        indexed = (await getIsContractIndexed({ data: { chainId: p.chainId, address: p.address } }))
          .indexed;
        if (indexed) break;
        setMessage("Waiting for the explorer to index the contract…");
        await new Promise((r) => setTimeout(r, 4000));
      }
      if (!indexed) {
        setState("failed");
        setMessage(rejectionMessage("not_indexed", explorer, ""));
        return false;
      }

      setState("submitting");
      setMessage(`Submitting source to ${explorer}…`);

      const res = p.standardJsonInput
        ? await submitStandardJsonVerification({
            data: {
              chainId: p.chainId,
              address: p.address,
              contractName: p.qualifiedContractName ?? p.contractName,
              standardJsonInput: p.standardJsonInput,
              compilerVersion: p.compilerVersion,
              constructorArgs: p.constructorArgs,
              licenseType: p.licenseType ?? "mit",
            },
          })
        : await submitVerification({
            data: {
              chainId: p.chainId,
              address: p.address,
              contractName: p.contractName,
              sourceCode: p.sourceCode,
              compilerVersion: p.compilerVersion,
              optimization: p.optimization ?? false,
              optimizationRuns: p.optimizationRuns ?? 200,
              evmVersion: p.evmVersion ?? DEFAULT_EVM_VERSION,
              licenseType: p.licenseType ?? "mit",
            },
          });
      if (!res.ok) {
        // An outright rejection is final for this source: say why now rather
        // than polling for two minutes and then calling it "still pending".
        setState("failed");
        setMessage(rejectionMessage(res.reason, explorer, res.message));
        return false;
      }

      setState("pending");
      setMessage("Verification submitted: waiting for the explorer to confirm…");

      for (let i = 0; i < MAX_POLLS; i++) {
        await new Promise((r) => setTimeout(r, POLL_MS));
        const s = await getVerificationStatus({
          data: { chainId: p.chainId, address: p.address },
        });
        if (s.verified) {
          setState("verified");
          setMessage(`Contract verified on ${explorer}.`);
          return true;
        }
        if ("partial" in s && s.partial) {
          // Bytecode matched, metadata (comments, paths) differed: the
          // explorer has its answer, so there is nothing more to wait for.
          setState("verified");
          setMessage(`Partially verified on ${explorer}: the bytecode matches.`);
          return true;
        }
      }
      // Blockscout verifies accepted submissions in the background and does
      // not report a background failure over its REST API, so after the
      // polling window the honest answer is "not confirmed", with the way on.
      setState("failed");
      setMessage(
        `${explorer} has not confirmed it after 2 minutes. It may still finish; otherwise check the compiler version, optimizer and EVM version, and retry.`,
      );
      return false;
    } catch (e) {
      setState("failed");
      setMessage(
        `Verification request failed: ${e instanceof Error ? e.message : String(e)}. You can retry.`,
      );
      return false;
    }
  }, []);

  const reset = useCallback(() => {
    setState("idle");
    setMessage("");
  }, []);

  return { verify, reset, state, message };
}
