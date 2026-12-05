import { useState, useMemo, useEffect, useRef } from "react";
import { Link } from "@tanstack/react-router";
import { X, Rocket, ExternalLink, Copy, Check } from "lucide-react";
import {
  useDeployContract,
  useWaitForTransactionReceipt,
  useSwitchChain,
  usePublicClient,
} from "wagmi";
import { useAccount } from "wagmi";
import { encodeDeployData, type Abi } from "viem";
import { toast } from "sonner";
import { useProjectRegistry } from "@/hooks/useProjectRegistry";
import { useSponsorTopup } from "@/hooks/useSponsorTopup";
import { ContractInteractor } from "@/components/editor/ContractInteractor";
import { VerifyCard } from "@/components/deploy/VerifyCard";
import { NetworkMismatchModal } from "@/components/web3/NetworkMismatchModal";
import { chainConfig, nativeSymbol } from "@/lib/chains";
import { chainById } from "@/lib/active-chain";
import { slugForChainId } from "@/lib/explorer/network";
import { encodeConstructorArgs } from "@/lib/verify/constructorArgs";
import { parseArgs as parseAbiArgs } from "@/lib/abiArgParser";
import { ONCHAIN_WRITE_GAS, padGasEstimate } from "@/lib/contracts";
import { paddedTopupCost, isSponsorEligibleChain } from "@/lib/sponsor/pricing";
import type { TerminalLine } from "@/components/shared/TerminalOutput";
import { txErrorMessage } from "@/lib/web3/tx-error";
import { deployReceiptProblem } from "@/lib/web3/deploy-receipt";
import { useCopy } from "@/hooks/useCopy";
import { latestFrom, trackTx, useTransactions, watchTx } from "@/lib/tx-tracker";

/** How long to wait for a deploy to be mined before saying it was not. */
const DEPLOY_RECEIPT_TIMEOUT_MS = 180_000;

interface ContractInfo {
  abi: unknown[];
  bytecode: `0x${string}`;
  deployedBytecode: `0x${string}`;
  /** Fully-qualified "File.sol:Name" for source verification. */
  qualifiedName: string;
}

interface Props {
  contracts: Record<string, ContractInfo>;
  chainId: number;
  /** solc version used to compile (e.g. "0.8.20"), for source verification. */
  compilerVersion: string;
  /** Exact solc standard-JSON the editor compiled, for source verification. */
  standardJsonInput?: string;
  onClose: () => void;
  onLog: (line: TerminalLine) => void;
  /** Called once the deployment is confirmed (a tutorial step listens). */
  onDeployed?: (address: `0x${string}`, contractName: string) => void;
  /** Opened from the terminal's `deploy`: which contract, its constructor
   *  arguments in order, and whether to start the deploy straight away (it
   *  still goes through the wallet's review screen). */
  initial?: { contract?: string; args?: string[]; autoStart?: boolean };
  /** Which page this panel is on, so a deploy sent from it is shown again
   *  when the person comes back (or reloads) before or after it confirms. */
  origin?: string;
}

export function DeployPanel({
  contracts,
  chainId,
  compilerVersion,
  standardJsonInput,
  onClose,
  onLog,
  onDeployed,
  initial,
  origin = "editor",
}: Props) {
  const names = Object.keys(contracts);
  const [selected, setSelected] = useState(
    initial?.contract && contracts[initial.contract] ? initial.contract : (names[0] ?? ""),
  );
  const contract = contracts[selected];
  const { address, isConnected, chainId: walletChainId } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const publicClient = usePublicClient({ chainId });
  const { recordDeployment } = useProjectRegistry();
  const { deployContractAsync } = useDeployContract();
  const onSponsorChain = isSponsorEligibleChain(chainId);
  const {
    available: sponsorAvailable,
    checking: sponsorChecking,
    ensureFunded,
  } = useSponsorTopup(chainId);
  const sponsorEligible = sponsorAvailable && onSponsorChain;
  const [useSponsor, setUseSponsor] = useState(false);
  const [txHash, setTxHash] = useState<`0x${string}` | null>(null);
  const [deploying, setDeploying] = useState(false);
  const [deployed, setDeployed] = useState<{ addr: `0x${string}` } | null>(null);
  const [args, setArgs] = useState<Record<string, string>>(() => {
    // Positional arguments from the terminal, by the constructor's names.
    const abi = contracts[initial?.contract ?? ""]?.abi ?? contracts[names[0] ?? ""]?.abi ?? [];
    const ctor = (abi as Array<{ type?: string; inputs?: Array<{ name: string }> }>).find(
      (x) => x.type === "constructor",
    );
    const out: Record<string, string> = {};
    (ctor?.inputs ?? []).forEach((input, i) => {
      if (initial?.args?.[i] !== undefined) out[input.name] = initial.args[i];
    });
    return out;
  });
  // ABI-encoded constructor args, captured at deploy time for source verification.
  const [encodedCtorArgs, setEncodedCtorArgs] = useState<`0x${string}` | undefined>(undefined);
  const [mismatchOpen, setMismatchOpen] = useState(false);
  const [switching, setSwitching] = useState(false);

  // Selected network (chainId prop) must match the wallet before broadcasting.
  const walletMismatch = isConnected && walletChainId !== chainId;

  // On the chain the deploy was sent to, not whichever the wallet is on now.
  // Bounded: a transaction that is never mined (dropped, or stuck behind a
  // nonce gap) ends in an error the person can act on, not an endless
  // "Waiting for confirmation".
  const {
    data: receipt,
    error: receiptError,
    isError: receiptFailed,
  } = useWaitForTransactionReceipt({
    hash: txHash as `0x${string}` | undefined,
    chainId,
    timeout: DEPLOY_RECEIPT_TIMEOUT_MS,
    query: { retry: false },
  });

  // Parse constructor args from ABI
  const constructorArgs = useMemo(() => {
    if (!contract?.abi) return [];
    const c = contract.abi.find(
      (item: unknown) =>
        typeof item === "object" &&
        item !== null &&
        (item as Record<string, unknown>).type === "constructor",
    ) as { inputs?: Array<{ name: string; type: string; internalType?: string }> } | undefined;
    return c?.inputs ?? [];
  }, [contract]);

  // Whether this wallet actually needs a top-up for this specific deploy -
  // null while checking. When it comes back false, the "Gas-free deploy"
  // option goes inert (see render below): offering sponsorship a wallet
  // doesn't need is just confusing, and forcing `useSponsor` back to false
  // means a stale "checked" state from a moment ago can't silently request
  // an unnecessary top-up. Debounced since `args` changes on every keystroke
  // in the constructor-arg fields, and this fires a real RPC estimate.
  const [needsTopup, setNeedsTopup] = useState<boolean | null>(null);
  useEffect(() => {
    if (!sponsorEligible || !contract || !address || !publicClient) {
      setNeedsTopup(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const parsed = parseAbiArgs(constructorArgs, args);
        const data = encodeDeployData({
          abi: contract.abi as Abi,
          bytecode: contract.bytecode,
          args: parsed as unknown[],
        });
        const [estimate, gasPrice, balance] = await Promise.all([
          publicClient.estimateGas({ account: address, data }),
          publicClient.getGasPrice(),
          publicClient.getBalance({ address }),
        ]);
        if (cancelled) return;
        const needed = paddedTopupCost(estimate, gasPrice, 2n * ONCHAIN_WRITE_GAS);
        setNeedsTopup(needed > balance);
      } catch {
        // Can't tell: fail open (show the option) rather than hide a
        // control that might genuinely be needed.
        if (!cancelled) setNeedsTopup(true);
      }
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [sponsorEligible, contract, address, publicClient, args, constructorArgs]);

  useEffect(() => {
    if (needsTopup !== true) setUseSponsor(false);
  }, [needsTopup]);

  // `deploy` from the terminal starts once the panel is ready, exactly once.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!initial?.autoStart || autoStarted.current || !contract || !address) return;
    autoStarted.current = true;
    void handleDeploy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial?.autoStart, contract, address]);

  const handleDeploy = async () => {
    if (!contract || !address) return;
    if (walletMismatch) {
      setMismatchOpen(true);
      return;
    }
    setDeploying(true);
    const ts = new Date().toLocaleTimeString();
    const cfg = chainConfig(chainId);
    try {
      const parsed = parseAbiArgs(constructorArgs, args);
      // Remember the encoded args so the post-deploy VerifyCard can pass them
      // explicitly (more reliable than Blockscout's autodetect).
      const encoded = encodeConstructorArgs(contract.abi, parsed);
      setEncodedCtorArgs(encoded);

      // Gas sponsorship tops up THIS wallet with just enough native gas
      // token to cover the deploy (and the registry write after it): it
      // never broadcasts anything itself. The deploy below runs exactly like a normal
      // self-paid deploy either way, so the connected wallet is always the
      // genuine deployer of record.
      if (useSponsor && sponsorEligible) {
        onLog({
          text: `[${ts}] [Deploy] Requesting a gas top-up from DevStation...`,
          status: "pending",
        });
        const result = await ensureFunded({
          abi: contract.abi as unknown[],
          bytecode: contract.bytecode,
          args: parsed,
          chainId,
          requesterAddress: address,
        });
        onLog({
          text: result.toppedUp
            ? `[${ts}] [Deploy] ✓ Wallet funded (${result.txHash})`
            : `[${ts}] [Deploy] Wallet already had enough gas: no top-up needed`,
          status: "success",
        });
      }

      onLog({
        text: `[${ts}] [Deploy] Deploying ${selected} to ${cfg.name}...`,
        status: "pending",
      });

      // Pad the deploy's gas limit on chains whose eth_estimateGas lowballs
      // constructor-heavy CREATE calls (documented for QIE in
      // src/lib/contracts.ts). Best-effort: if estimation itself fails, fall
      // through and let the wallet estimate as before rather than blocking
      // the deploy.
      let gasLimit: bigint | undefined;
      if (publicClient && address) {
        try {
          const data = encodeDeployData({
            abi: contract.abi as Abi,
            bytecode: contract.bytecode,
            args: parsed as unknown[],
          });
          const estimate = await publicClient.estimateGas({ account: address, data });
          gasLimit = padGasEstimate(estimate);
        } catch {
          /* fall back to wallet-side estimation */
        }
      }

      const hash = await deployContractAsync({
        abi: contract.abi as [],
        bytecode: contract.bytecode,
        args: parsed.length > 0 ? parsed : undefined,
        gas: gasLimit,
        chainId,
      });
      // A new deploy: its receipt is recorded once, whatever happened to the
      // last one (recordedRef used to stay set, so a second deploy from the
      // same panel was never recorded or shown).
      recordedRef.current = false;
      setDeployed(null);
      setTxHash(hash);
      // Saved and followed outside this panel: if the person leaves, closes
      // the panel or reloads, the deploy still reaches Projects.
      void trackTx({
        hash,
        chainId,
        kind: "deploy",
        title: `Deploy ${selected}`,
        origin,
        from: address,
        record: {
          name: selected,
          templateId: "custom",
          templateName: "Custom Solidity",
          constructorArgs: {},
          chainId,
          abi: contract.abi,
          deployer: address?.toLowerCase(),
          standardJsonInput,
          qualifiedName: contract.qualifiedName,
          compilerVersion,
          constructorArgsEncoded: encoded,
        },
      });
      onLog({ text: `[${ts}] [Deploy] TX submitted: ${hash}`, status: "success" });
      onLog({ text: `[${ts}] [Deploy] Waiting for confirmation...`, status: "pending" });

      // Wait is handled by useWaitForTransactionReceipt in a parent effect-like way
      toast.success("Transaction sent");
    } catch (err) {
      onLog({
        text: `[${ts}] [Error] ${err instanceof Error ? err.message : "Deploy failed"}`,
        status: "error",
      });
      toast.error(txErrorMessage(err, "Deploy failed"));
    } finally {
      setDeploying(false);
    }
  };

  // Once the deployment receipt arrives, record it (on-chain registry when
  // configured, always localStorage) and surface the address.
  const recordedRef = useRef(false);
  // Latest callback, read when the receipt lands, so the effect below does not
  // re-run (and re-record) when a parent passes a new function.
  const onDeployedRef = useRef(onDeployed);
  onDeployedRef.current = onDeployed;
  // This panel shows its deploy itself: no toast for it while it is open.
  useEffect(() => (txHash ? watchTx(txHash) : undefined), [txHash]);

  // Back on the page (or after a reload) with a deploy sent from it: still
  // pending, the panel waits for it again; confirmed while away, it shows the
  // address (Projects already has it) and the page hears it was deployed.
  const restoredRef = useRef(false);
  // A deploy picked up again here was compiled before the page was left: its
  // Projects record (with that compile's sources) is the tracker's to settle,
  // not rebuilt from whatever the editor holds now.
  const resumedRef = useRef<string | null>(null);
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    useTransactions.getState().hydrate();
    const last = latestFrom(origin, "deploy");
    if (!last || last.chainId !== chainId) return;
    const name = last.title.replace(/^Deploy /, "");
    if (contracts[name]) setSelected(name);
    if (last.status === "pending") {
      resumedRef.current = last.hash;
      setTxHash(last.hash);
      onLog({
        text: `[${new Date().toLocaleTimeString()}] [Deploy] Still waiting for ${last.hash}...`,
        status: "pending",
      });
    } else if (
      last.status === "success" &&
      last.contractAddress &&
      Date.now() - (last.settledAt ?? 0) < 15 * 60_000
    ) {
      recordedRef.current = true;
      setTxHash(last.hash);
      setDeployed({ addr: last.contractAddress as `0x${string}` });
      onDeployedRef.current?.(last.contractAddress as `0x${string}`, name);
    }
    // Once, on open: the panel's own deploys take over from here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The receipt never came (timeout or RPC failure): say so, once per deploy.
  useEffect(() => {
    if (!receiptFailed || !txHash || recordedRef.current) return;
    recordedRef.current = true;
    const ts = new Date().toLocaleTimeString();
    const why = txErrorMessage(receiptError, "no receipt");
    onLog({
      text: `[${ts}] [Error] No confirmation for ${txHash} (${why}). It may still be mined: check the explorer before deploying again.`,
      status: "error",
    });
    toast.error("Deploy not confirmed: check the transaction in the explorer");
  }, [receiptFailed, receiptError, txHash, onLog]);

  useEffect(() => {
    if (!receipt || !txHash || recordedRef.current) return;
    // Only this deploy's receipt.
    if (receipt.transactionHash.toLowerCase() !== txHash.toLowerCase()) return;
    recordedRef.current = true;
    const ts = new Date().toLocaleTimeString();
    // A mined transaction is not a deployed contract: a constructor that
    // reverts still produces a receipt, with status "reverted" and no code at
    // the address. Reporting that as deployed (and saving it to Projects)
    // was how a failed deploy looked like a success.
    const failure = deployReceiptProblem(receipt);
    if (failure) {
      onLog({ text: `[${ts}] [Error] ${failure}`, status: "error" });
      toast.error("Deploy reverted: no contract was created");
      return;
    }
    const addr = receipt.contractAddress as `0x${string}`;
    setDeployed({ addr });
    onDeployedRef.current?.(addr, selected);
    onLog({ text: `[${ts}] [Deploy] ✓ Confirmed: address: ${addr}`, status: "success" });
    if (resumedRef.current?.toLowerCase() === txHash.toLowerCase()) return;
    const cfg = chainConfig(chainId);
    void recordDeployment({
      contractAddress: addr,
      templateId: "custom",
      projectName: selected,
      network: cfg.name,
      txHash,
      chainId,
      abi: contract?.abi,
      standardJsonInput,
      qualifiedName: contract?.qualifiedName,
      compilerVersion,
      constructorArgsEncoded: encodedCtorArgs,
    })
      // recordDeployment resolves only once the registry record is mined, and
      // true only when there was a registry to record in.
      .then((recorded) => {
        if (recorded) {
          onLog({ text: `[${ts}] [Deploy] ✓ Recorded in ProjectRegistry`, status: "success" });
        }
      })
      .catch((err: unknown) => {
        const why = err instanceof Error ? err.message.split("\n")[0] : "unknown error";
        onLog({
          text: `[${ts}] [Warning] Saved locally; on-chain registry record failed (${why})`,
          status: "warning",
        });
      });
  }, [
    receipt,
    txHash,
    chainId,
    selected,
    contract,
    recordDeployment,
    onLog,
    standardJsonInput,
    compilerVersion,
    encodedCtorArgs,
  ]);

  const { copied, copy } = useCopy();

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-[400px] max-w-[92vw] border-l border-border bg-surface shadow-lg">
      <div className="flex h-full flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="font-mono text-sm font-bold text-primary">Deploy</h2>
          <button
            aria-label="Close the deploy panel"
            onClick={onClose}
            className="text-meta hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-4 p-4">
          {/* Contract selector */}
          <div>
            <div className="mb-1 font-mono text-[10.5px] uppercase tracking-wider text-meta">
              Contract
            </div>
            <select
              value={selected}
              onChange={(e) => {
                setSelected(e.target.value);
                setArgs({});
              }}
              className="w-full rounded border border-border bg-background px-2 py-1.5 font-mono text-xs text-foreground"
            >
              {names.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>

          {/* Constructor args */}
          {constructorArgs.length > 0 ? (
            <div>
              <div className="mb-2 font-mono text-[10.5px] uppercase tracking-wider text-meta">
                Constructor Arguments
              </div>
              {constructorArgs.map((a) => (
                <div key={a.name} className="mb-2">
                  <div className="flex items-baseline justify-between font-mono text-[10.5px]">
                    <span className="text-foreground">{a.name}</span>
                    <span className="text-meta">{a.type}</span>
                  </div>
                  {a.type === "bool" ? (
                    <button
                      onClick={() =>
                        setArgs((p) => ({
                          ...p,
                          [a.name]: p[a.name] === "true" ? "false" : "true",
                        }))
                      }
                      className={`mt-0.5 inline-flex h-5 w-9 items-center rounded-full border border-border ${args[a.name] === "true" ? "bg-primary" : "bg-background"}`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-foreground transition ${args[a.name] === "true" ? "translate-x-5" : "translate-x-0.5"}`}
                      />
                    </button>
                  ) : (
                    <input
                      value={args[a.name] ?? ""}
                      onChange={(e) => setArgs((p) => ({ ...p, [a.name]: e.target.value }))}
                      placeholder={a.type === "address" ? "0x..." : ""}
                      className={`mt-0.5 w-full rounded border bg-background px-2 py-1 font-mono text-[11px] text-foreground placeholder:text-meta ${
                        a.type === "address" &&
                        (args[a.name] ?? "").length > 0 &&
                        !/^0x[a-fA-F0-9]{40}$/.test((args[a.name] ?? "").trim())
                          ? "border-danger focus:border-danger"
                          : "border-border"
                      }`}
                    />
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="font-mono text-[11px] text-meta">No constructor arguments</p>
          )}

          {/* Gas sponsorship (sponsor-eligible mainnets only): inert once
              the wallet is confirmed to already hold enough native gas
              token, since offering it then would be a no-op at best and
              confusing at worst. */}
          {sponsorEligible ? (
            needsTopup === false ? (
              <label className="flex cursor-not-allowed items-center gap-1.5 font-mono text-[11px] text-meta opacity-60">
                <input
                  type="checkbox"
                  checked={false}
                  disabled
                  className="h-3.5 w-3.5 rounded border-border"
                />
                Gas-free deploy, not needed, your wallet already has enough {nativeSymbol(chainId)}
              </label>
            ) : (
              <label className="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                <input
                  type="checkbox"
                  checked={useSponsor}
                  disabled={needsTopup === null}
                  onChange={(e) => setUseSponsor(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-border"
                />
                {needsTopup === null
                  ? "Checking gas requirement…"
                  : "Gas-free deploy (DevStation tops up your wallet)"}
              </label>
            )
          ) : (
            onSponsorChain && (
              <p className="font-mono text-[10.5px] text-meta">
                {sponsorChecking ? "Checking gas sponsorship…" : "You pay gas for this deploy."}
              </p>
            )
          )}

          {/* Deploy button */}
          <button
            onClick={handleDeploy}
            disabled={deploying || !address}
            className="flex w-full items-center justify-center gap-2 rounded bg-primary px-3 py-2 font-mono text-xs font-bold text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
          >
            <Rocket className="h-3.5 w-3.5" /> {deploying ? "Deploying…" : "Deploy Contract"}
          </button>
          {!address && (
            <p className="text-center font-mono text-[10.5px] text-meta">
              Connect a wallet to deploy
            </p>
          )}

          {/* Post-deploy */}
          {deployed && (
            <div className="space-y-2 rounded border border-success/40 bg-success/5 p-3">
              <div className="font-mono text-[10.5px] uppercase tracking-wider text-success">
                Deployed
              </div>
              <div className="break-all font-mono text-[11px] text-foreground">{deployed.addr}</div>
              <div className="flex gap-2">
                <button
                  onClick={() => void copy(deployed.addr)}
                  className="flex items-center gap-1 font-mono text-[10.5px] text-meta hover:text-foreground"
                >
                  {copied ? (
                    <Check className="h-3 w-3 text-success" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}{" "}
                  Copy
                </button>
                <Link
                  to="/explorer/$network/address/$hash"
                  params={{ network: slugForChainId(chainId), hash: deployed.addr }}
                  className="flex items-center gap-1 font-mono text-[10.5px] text-primary hover:underline"
                >
                  Explorer <ExternalLink className="h-3 w-3" />
                </Link>
                <Link
                  to="/hackathons"
                  search={{ chainId, contract: deployed.addr }}
                  className="flex items-center gap-1 font-mono text-[10.5px] text-primary hover:underline"
                >
                  Submit to a hackathon
                </Link>
              </div>
            </div>
          )}

          {/* Auto source-verification (standard-input → handles OZ imports) */}
          {deployed && (
            <VerifyCard
              chainId={chainId}
              address={deployed.addr}
              contractName={selected}
              sourceCode=""
              compilerVersion={compilerVersion}
              standardJsonInput={standardJsonInput}
              qualifiedContractName={contract?.qualifiedName}
              constructorArgs={encodedCtorArgs}
            />
          )}

          {/* Post-deploy contract interaction */}
          {deployed && contract?.abi && contract.abi.length > 0 && (
            <div className="border-t border-border pt-3">
              <div className="mb-2 font-mono text-[10.5px] uppercase tracking-wider text-meta">
                Interact
              </div>
              <ContractInteractor
                contractAddress={deployed.addr}
                abi={contract.abi}
                chainId={chainId}
              />
            </div>
          )}
        </div>
      </div>
      <NetworkMismatchModal
        isOpen={mismatchOpen}
        onClose={() => setMismatchOpen(false)}
        switching={switching}
        targetNetwork={chainConfig(chainId).name}
        walletNetwork={chainById(walletChainId)?.name ?? `Chain ${walletChainId}`}
        onSwitchNetwork={async () => {
          setSwitching(true);
          try {
            await switchChainAsync({ chainId });
            setMismatchOpen(false);
          } catch {
            /* user rejected; leave modal open */
          } finally {
            setSwitching(false);
          }
        }}
      />
    </div>
  );
}
