import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { trackTx, watchTx } from "@/lib/tx-tracker";
import { z } from "zod";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  Copy,
  Rocket,
  Upload,
  Search,
  Compass,
  Flag,
  Info,
} from "lucide-react";
import { toast } from "sonner";
import { useAccount, useDeployContract, useGasPrice, usePublicClient } from "wagmi";
import { encodeDeployData, formatEther, type Abi } from "viem";
import { PageHeader } from "@/components/shared/PageHeader";
import { CodeBlock } from "@/components/shared/CodeBlock";
import { TerminalOutput, type TerminalLine } from "@/components/shared/TerminalOutput";
import { TxHashChip } from "@/components/shared/TxHashChip";
import { AddressChip } from "@/components/shared/AddressChip";
import {
  TEMPLATES,
  getTemplate,
  categoryColor,
  templateNeedsImage,
  templateLabel,
  type Template,
  type ConstructorArg,
  type ArgDefaultSource,
} from "@/lib/data/templates";
import { nativeSymbol, qieMainnet } from "@/lib/chains";
import { chainById } from "@/lib/active-chain";
import { labelCategoryForTemplate } from "@/lib/labels/categories";
import { qusdcAddress, qieIdAddress, qieMainnetContract } from "@/lib/contracts";
import { slugForChainId, devstationExplorerBase } from "@/lib/explorer/network";
import { useActiveChain } from "@/hooks/useActiveChain";
import { useProjectRegistry } from "@/hooks/useProjectRegistry";
import { useContractLabels } from "@/hooks/useContractLabels";
import { useSponsorTopup } from "@/hooks/useSponsorTopup";
import { ONCHAIN_WRITE_GAS, padGasEstimate } from "@/lib/contracts";
import { paddedTopupCost, isSponsorEligibleChain } from "@/lib/sponsor/pricing";
import { useUserTemplates } from "@/lib/user-templates";
import { NetworkMismatchModal } from "@/components/web3/NetworkMismatchModal";
import { VerifyCard } from "@/components/deploy/VerifyCard";
import { ContractInteractor } from "@/components/editor/ContractInteractor";
import { compile } from "@/lib/compiler";
import { paidListingFor } from "@/lib/marketplace/paid";
import { encodeConstructorArgs } from "@/lib/verify/constructorArgs";
import { txErrorMessage } from "@/lib/web3/tx-error";
import { deployReceiptProblem } from "@/lib/web3/deploy-receipt";
import { starterArgs } from "@/lib/starters";
import { parseTemplateArgs } from "@/lib/template-args";
import { LogoLoader } from "@/components/shared/LogoLoader";
import { carryParams, clip } from "@/lib/hackathons/carry";
import { copyText } from "@/lib/clipboard";

const search = z.object({
  template: z.string().optional(),
  /** A start-screen starter: its arguments arrive filled in (lib/starters.ts). */
  starter: z.string().optional(),
});

export const Route = createFileRoute("/launchkit/deploy")({
  validateSearch: search,
  // A template that is sold now opens its paid listing, never a free deploy.
  beforeLoad: ({ search: current }) => {
    const paid = paidListingFor(current.template);
    if (paid) {
      throw redirect({
        to: "/launchkit/marketplace/$listingId",
        params: { listingId: paid },
        replace: true,
      });
    }
  },
  head: () => ({
    meta: [{ title: "Deploy a Contract: DevStation LaunchKit" }],
  }),
  component: DeployRoute,
});

function DeployRoute() {
  return <DeployWizard />;
}

type Stage = "select" | "configure" | "deploying" | "success";

function DeployWizard() {
  const { template: presetId, starter } = Route.useSearch();
  const { address, isConnected } = useAccount();
  const { chainId, chain, config, walletMismatch, walletChainId, syncWallet, select } =
    useActiveChain();
  const { recordDeployment } = useProjectRegistry();
  const { submitLabel, onChain: labelsOnChain } = useContractLabels();
  const userTemplates = useUserTemplates((s) => s.templates);
  const hydrateTemplates = useUserTemplates((s) => s.hydrate);
  useEffect(() => {
    hydrateTemplates();
  }, [hydrateTemplates]);
  const { deployContractAsync } = useDeployContract();
  const publicClient = usePublicClient();
  // The live gas price for the cost preview (Mainnet 1.125 gwei, Testnet a
  // few wei): a fixed guess overstated testnet costs by eight orders.
  const { data: liveGasPrice } = useGasPrice({ chainId: chain.id as 1983 | 1990 });
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [mismatchOpen, setMismatchOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const onSponsorChain = isSponsorEligibleChain(chain.id);
  const {
    available: sponsorAvailable,
    checking: sponsorChecking,
    ensureFunded,
  } = useSponsorTopup(chain.id);
  const sponsorEligible = sponsorAvailable && onSponsorChain;
  const [useSponsor, setUseSponsor] = useState(false);

  const [stage, setStage] = useState<Stage>(presetId ? "configure" : "select");
  const [templateId, setTemplateId] = useState<string | null>(presetId ?? null);
  const [filter, setFilter] = useState("");
  const [args, setArgs] = useState<Record<string, string>>(
    () => starterArgs(starter, presetId) ?? {},
  );
  // Per-field argument errors stay hidden until the first Deploy attempt, so a
  // freshly opened form isn't covered in red before anything is typed.
  const [showArgErrors, setShowArgErrors] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [deployLines, setDeployLines] = useState<TerminalLine[]>([]);
  const [deployResult, setDeployResult] = useState<null | {
    address: string;
    txHash: string;
    block: number;
  }>(null);
  // Captured at deploy time so the success screen can auto-verify via the robust
  // standard-input path (exact solc input + qualified name + encoded args).
  const [verifyMeta, setVerifyMeta] = useState<null | {
    /** The compiled ABI: every function, for the "Try it" forms. */
    abi: unknown[];
    standardJsonInput: string;
    qualifiedName: string;
    constructorArgs?: `0x${string}`;
  }>(null);

  const template = templateId
    ? (getTemplate(templateId) ?? userTemplates.find((t) => t.id === templateId) ?? null)
    : null;

  // Whether this wallet actually needs a top-up to deploy `template`: null
  // while checking. When false, the "Gas-free deploy" option goes inert
  // (see render below): offering sponsorship a wallet doesn't need is just
  // confusing. Uses the template's static estimatedGas (bytecode isn't
  // compiled yet at this point in the wizard: compiling early just to
  // check this isn't worth it) rather than a live per-args estimate, so this
  // is deliberately approximate; the actual top-up request re-checks
  // precisely against the real compiled bytecode right before deploying.
  const [needsTopup, setNeedsTopup] = useState<boolean | null>(null);
  useEffect(() => {
    if (!sponsorEligible || !template || !address || !publicClient) {
      setNeedsTopup(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [gasPrice, balance] = await Promise.all([
          publicClient.getGasPrice(),
          publicClient.getBalance({ address }),
        ]);
        if (cancelled) return;
        const needed = paddedTopupCost(
          BigInt(template.estimatedGas),
          gasPrice,
          2n * ONCHAIN_WRITE_GAS,
        );
        setNeedsTopup(needed > balance);
      } catch {
        if (!cancelled) setNeedsTopup(true); // can't tell: fail open
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sponsorEligible, template, address, publicClient]);

  useEffect(() => {
    if (needsTopup !== true) setUseSponsor(false);
  }, [needsTopup]);

  const filteredTemplates = useMemo(() => {
    const q = filter.toLowerCase();
    return TEMPLATES.filter(
      (t) => !q || t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q),
    );
  }, [filter]);

  const handleSelectTemplate = (t: Template) => {
    setTemplateId(t.id);
    setProjectName(t.name);
    setShowArgErrors(false);
    // Addresses are filled in by the effect below, for this network.
    autoFilled.current = {};
    setArgs({});
  };

  // Pre-fill arguments from known addresses for the ACTIVE chain, and keep
  // them right as things change: a ?template= link selects the template on
  // first render, the wallet (the instant wallet especially) connects a
  // moment later, and the network can be switched while the form is open.
  //
  // Ownership args get the connected wallet: these templates take an
  // explicit owner rather than msg.sender, because on a gas-sponsored deploy
  // msg.sender is the sponsor wallet (see src/lib/data/templates.ts).
  //
  // Token and registry args come from the chain's own deployment, and are
  // left BLANK where that contract does not exist on this network, so the
  // user is prompted instead of being handed a wrong-network address.
  //
  // Only fields that are empty, or still hold what was filled in here, are
  // touched: an address the person typed is never replaced.
  const autoFilled = useRef<Record<string, string>>({});
  // Whether the person is still on this page, and the deploy it is showing.
  const mountedRef = useRef(true);
  const unwatchRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      unwatchRef.current?.();
      unwatchRef.current = null;
    };
  }, []);
  useEffect(() => {
    if (!template) return;
    const known: Record<ArgDefaultSource, string> = {
      wallet: address ?? "",
      qusdc: qusdcAddress(chain.id),
      qieId: qieIdAddress(chain.id),
      qieWalletStore: qieMainnetContract("qieWalletStore", chain.id),
      qiePaidStore: qieMainnetContract("qiePaidStore", chain.id),
      qieDefaultName: qieMainnetContract("qieDefaultName", chain.id),
      qieWalletRegistry: qieMainnetContract("qieWalletRegistry", chain.id),
      qiedexRouter: qieMainnetContract("qiedexRouter", chain.id),
    };
    setArgs((cur) => {
      let changed = false;
      const out = { ...cur };
      for (const a of template.args) {
        const source = argSource(a);
        if (!source) continue;
        const v = cur[a.name] ?? "";
        const prev = autoFilled.current[a.name];
        const ours = v === "" || (prev !== undefined && v.toLowerCase() === prev.toLowerCase());
        if (!ours) continue;
        const next = known[source];
        autoFilled.current[a.name] = next;
        if (v !== next) {
          out[a.name] = next;
          changed = true;
        }
      }
      return changed ? out : cur;
    });
  }, [address, template, chain.id]);

  const handleConfigure = () => {
    if (!template) return;
    setStage("configure");
  };

  const log = (text: string, status: TerminalLine["status"] = "pending") =>
    setDeployLines((p) => [...p, { text, status }]);

  // Read a chosen image file into a data URL stored with the deployment.
  const onPickImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_500_000) {
      toast.error("Image too large: keep it under ~1.5 MB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setImageUrl(typeof reader.result === "string" ? reader.result : "");
    reader.readAsDataURL(file);
  };

  // Real on-chain deploy: compile in-browser, send the creation tx through the
  // connected wallet, wait for the receipt, and record it.
  const startDeploy = async () => {
    if (!template || !address || !publicClient) return;
    // QIE ID, QUSDC and QIEDEX exist on mainnet only: never deploy a contract
    // pointed at addresses that are empty on this network.
    if (template.mainnetOnly && chain.id !== qieMainnet.id) {
      toast.error("Switch to QIE Mainnet to deploy this template");
      return;
    }
    // Validate BEFORE compiling or prompting the wallet: a deploy can't be
    // undone, so a bad argument has to stop here, next to its field.
    const argCheck = parseTemplateArgs(template.args, args);
    if (!argCheck.ok) {
      setShowArgErrors(true);
      toast.error("Fix the highlighted constructor arguments before deploying");
      return;
    }
    // Selected network must match the wallet's chain before we can broadcast.
    if (walletMismatch) {
      setMismatchOpen(true);
      return;
    }
    setStage("deploying");
    setDeployLines([]);
    const ts = () => new Date().toLocaleTimeString();

    try {
      log(`[${ts()}] [Compiler] Compiling ${template.name}.sol with solc 0.8.20...`);
      const result = await compile({
        sources: { [`${template.name}.sol`]: template.solidity },
        version: "0.8.20",
        mainFile: `${template.name}.sol`,
      });
      for (const imp of result.resolvedImports) {
        log(`[${ts()}] [Compiler] ✓ Resolved ${imp.path} via CDN`, "success");
      }
      if (result.status === "error") {
        for (const e of result.errors) log(`[${ts()}] [Error] ${e.formattedMessage}`, "error");
        toast.error("Compilation failed");
        return;
      }
      const contract = result.contracts[template.name];
      if (!contract) {
        log(`[${ts()}] [Error] Compiled output missing ${template.name}`, "error");
        return;
      }
      log(
        `[${ts()}] [Compiler] ✓ Compiled (${(contract.bytecode.length - 2) / 2} bytes)`,
        "success",
      );

      // Encode constructor args from the template's declared arg list.
      const encodedArgs = argCheck.args;
      // Stash everything source verification needs (exact solc input the worker
      // compiled, fully-qualified contract name, ABI-encoded constructor args).
      setVerifyMeta({
        abi: contract.abi as unknown[],
        standardJsonInput: result.standardJsonInput,
        qualifiedName: contract.qualifiedName,
        constructorArgs: encodeConstructorArgs(contract.abi as unknown[], encodedArgs),
      });
      // Gas sponsorship tops up THIS wallet with just enough native gas
      // token to cover the deploy (and the registry writes after it): it
      // never broadcasts anything itself. Everything below runs exactly like a normal
      // self-paid deploy either way, so the connected wallet is always the
      // genuine deployer of record.
      if (useSponsor && sponsorEligible) {
        log(`[${ts()}] [Deploy] Requesting a gas top-up from DevStation...`);
        try {
          const result = await ensureFunded({
            abi: contract.abi as unknown[],
            bytecode: contract.bytecode,
            args: encodedArgs,
            chainId: chain.id,
            requesterAddress: address,
          });
          log(
            result.toppedUp
              ? `[${ts()}] [Deploy] ✓ Wallet funded (${result.txHash})`
              : `[${ts()}] [Deploy] Enough gas: no top-up needed`,
            "success",
          );
        } catch (err) {
          const msg = txErrorMessage(err, "Gas top-up failed");
          log(`[${ts()}] [Error] [Sponsor] ${msg}`, "error");
          toast.error(msg);
          return;
        }
      }

      log(`[${ts()}] [Deploy] Submitting deployment to ${chain.name} (chain ${chain.id})...`);
      // Pad the gas limit: chains like QIE lowball eth_estimateGas for
      // constructor-heavy CREATE calls (see src/lib/contracts.ts). Falls
      // back to letting the wallet estimate if this itself fails.
      let gasLimit: bigint | undefined;
      try {
        const deployData = encodeDeployData({
          abi: contract.abi as Abi,
          bytecode: contract.bytecode,
          args: encodedArgs as unknown[],
        });
        const estimate = await publicClient.estimateGas({ account: address, data: deployData });
        gasLimit = padGasEstimate(estimate);
      } catch {
        /* fall back to wallet-side estimation */
      }
      const hash = await deployContractAsync({
        abi: contract.abi as [],
        bytecode: contract.bytecode,
        args: encodedArgs.length > 0 ? encodedArgs : undefined,
        chainId: chain.id,
        gas: gasLimit,
      });
      log(`[${ts()}] [Deploy] Transaction submitted: ${hash}`, "success");
      log(`[${ts()}] [Deploy] Waiting for confirmation...`);
      // Saved and followed outside this page: leaving or reloading it no
      // longer loses the deploy (it still reaches Projects, and the person is
      // told when it confirms).
      void trackTx({
        hash,
        chainId: chain.id,
        kind: "deploy",
        title: `Deploy ${projectName || template.name}`,
        origin: "deploy-wizard",
        from: address,
        record: {
          name: projectName || template.name,
          templateId: template.id,
          templateName: template.name,
          constructorArgs: {},
          chainId: chain.id,
          imageUrl: imageUrl.trim() || undefined,
          abi: contract.abi as unknown[],
          deployer: address?.toLowerCase(),
          standardJsonInput: result.standardJsonInput,
          qualifiedName: contract.qualifiedName,
          compilerVersion: "0.8.20",
          constructorArgsEncoded: encodeConstructorArgs(contract.abi as unknown[], encodedArgs),
        },
      });
      unwatchRef.current?.();
      unwatchRef.current = watchTx(hash);

      const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
      // Left the page while it confirmed: the tracker has recorded it and told
      // the person. The registry and label prompts are not opened over
      // whatever page they are on now.
      if (!mountedRef.current) return;
      // A mined transaction is not a deployed contract: a constructor that
      // reverts still has a receipt (status "reverted", and on some nodes a
      // contractAddress with no code behind it). Same check as DeployPanel.
      const failure = deployReceiptProblem(receipt);
      if (failure) {
        log(`[${ts()}] [Error] ${failure}`, "error");
        toast.error("Deploy reverted: no contract was created");
        return;
      }
      const deployedAddr = receipt.contractAddress as `0x${string}`;
      const blockNumber = Number(receipt.blockNumber);
      log(`[${ts()}] [Deploy] ✓ Confirmed in block ${blockNumber}`, "success");
      log(`[${ts()}] [Deploy] ✓ Contract deployed at ${deployedAddr}`, "success");
      log(`[${ts()}] [Projects] Save to your projects? (optional: reject to skip)`);

      await recordDeployment({
        contractAddress: deployedAddr,
        templateId: template.id,
        templateName: template.name,
        projectName: projectName || template.name,
        network: chain.name,
        txHash: hash,
        chainId: chain.id,
        imageUrl: imageUrl.trim() || undefined,
        abi: contract.abi as unknown[],
        standardJsonInput: result.standardJsonInput,
        qualifiedName: contract.qualifiedName,
        compilerVersion: "0.8.20",
        constructorArgsEncoded: encodeConstructorArgs(contract.abi as unknown[], encodedArgs),
      }).catch((err) => {
        // Non-fatal: the contract IS deployed and the local record is already
        // saved, so never fail the deploy here. But do not swallow it either -
        // silently losing the registry write is why a deploy could succeed and
        // then never appear on the Projects page with no explanation.
        const why = err instanceof Error ? err.message : "unknown error";
        log(`[${ts()}] [Registry] Not recorded onchain (${why}); saved locally.`, "warning");
      });

      // Verify on-chain: register the contract's name in the ContractLabelRegistry
      // (a second signature). Non-blocking: deploy already succeeded.
      if (labelsOnChain) {
        log(
          `[${ts()}] [Verify] Name it "${projectName || template.name}" in the explorer? (optional)`,
        );
        try {
          // A community label from the person's own wallet: only DevStation's
          // auto-labeler may pre-approve one, and the registry reverts for
          // anyone else. submitLabel resolves only once the label is mined.
          const named = await submitLabel({
            contractAddress: deployedAddr,
            name: projectName || template.name,
            category: labelCategoryForTemplate(template.category),
            description: template.description,
          });
          if (named) {
            log(
              `[${ts()}] [Verify] ✓ Name registered in ContractLabelRegistry (community label)`,
              "success",
            );
          } else {
            log(`[${ts()}] [Verify] No label registry on this network: name not registered`);
          }
        } catch (err) {
          log(
            `[${ts()}] [Verify] Name not registered: ${txErrorMessage(err, "rejected or unavailable")}`,
            "warning",
          );
        }
      }

      setDeployResult({ address: deployedAddr, txHash: hash, block: blockNumber });
      setStage("success");
    } catch (err) {
      const msg = txErrorMessage(err, "Deploy failed");
      log(`[${new Date().toLocaleTimeString()}] [Error] ${msg}`, "error");
      toast.error(msg);
    }
  };

  // The selected network and the wallet live in this browser, so the server
  // renders the default network and no wallet. A ?template= link opens
  // straight on the configure step, which shows both; render it once mounted
  // so the server and the browser agree.
  if (!mounted && stage !== "select") {
    return <LogoLoader label="Loading template…" className="min-h-[60vh]" />;
  }

  /* ─────── STAGE: SELECT ─────── */
  if (stage === "select") {
    return (
      <div>
        <PageHeader
          breadcrumb={["DevStation", "LaunchKit", "Deploy"]}
          title="Deploy a Contract"
          subtitle="Step 1 of 3 · Template"
        />
        <div className="space-y-4 py-6 px-5 sm:px-8 lg:px-12">
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search templates"
            className="w-full max-w-md rounded border border-border bg-background px-3 py-2 font-mono text-xs text-foreground placeholder:text-meta focus:border-primary focus:outline-none"
          />
          <div className="grid gap-2 md:grid-cols-2">
            {filteredTemplates.map((t) => {
              const selected = templateId === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => handleSelectTemplate(t)}
                  className={`flex items-start gap-3 rounded border p-3 text-left transition ${
                    selected
                      ? "border-info bg-info/5"
                      : "border-border bg-surface hover:border-primary/40"
                  }`}
                >
                  <div
                    className={`mt-0.5 flex h-4 w-4 items-center justify-center rounded-sm border ${
                      selected ? "border-info bg-info text-background" : "border-border"
                    }`}
                  >
                    {selected && <Check className="h-3 w-3" />}
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-foreground">
                        {templateLabel(t, chainId)}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10.5px] uppercase tracking-wider ${categoryColor(
                          t.category,
                        )}`}
                      >
                        {t.category}
                      </span>
                      {t.mainnetOnly && (
                        <span
                          className="rounded border border-success/40 px-1.5 py-0.5 font-mono text-[10.5px] uppercase tracking-wider text-success"
                          title={t.mainnetOnly}
                        >
                          Mainnet only
                        </span>
                      )}
                      {t.deployCount > 0 && (
                        <span className="ml-auto font-mono text-[10.5px] text-meta">
                          {t.deployCount} deploys
                        </span>
                      )}
                    </div>
                    <p
                      className="mt-1 line-clamp-1 text-xs text-muted-foreground"
                      title={t.description}
                    >
                      {t.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
          <div className="flex justify-end pt-4">
            <button
              disabled={!template}
              onClick={handleConfigure}
              className="flex items-center gap-2 rounded bg-primary px-4 py-2 font-mono text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
            >
              Continue <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  /* ─────── STAGE: CONFIGURE ─────── */
  if (stage === "configure" && template) {
    const gasCostNative =
      liveGasPrice !== undefined
        ? Number(formatEther(BigInt(template.estimatedGas) * liveGasPrice))
        : null;
    const argCheck = parseTemplateArgs(template.args, args);
    const argErrors = showArgErrors && !argCheck.ok ? argCheck.errors : {};
    return (
      <div>
        <PageHeader
          breadcrumb={["DevStation", "LaunchKit", "Deploy", templateLabel(template, chainId)]}
          title={`Configure ${templateLabel(template, chainId)}`}
          subtitle="Step 2 of 3 · Configure"
        />
        <div className="grid gap-6 p-6 lg:grid-cols-5">
          {/* Form */}
          <div className="space-y-4 lg:col-span-3">
            {template.mainnetOnly && chain.id !== qieMainnet.id && (
              <div className="flex flex-wrap items-center gap-3 rounded border border-warning/40 bg-warning/10 p-4">
                <p className="min-w-0 flex-1 text-xs text-foreground" title={template.mainnetOnly}>
                  <strong>QIE Mainnet only</strong> · uses real QIE for gas
                </p>
                <button
                  onClick={() => select(qieMainnet.id)}
                  className="shrink-0 rounded bg-primary px-3 py-1.5 font-mono text-[11px] font-semibold text-primary-foreground hover:bg-primary-hover"
                >
                  Switch to QIE Mainnet
                </button>
              </div>
            )}
            <div className="rounded border border-border bg-surface p-4">
              <div className="mb-3 flex items-center gap-2">
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10.5px] uppercase tracking-wider ${categoryColor(
                    template.category,
                  )}`}
                >
                  {template.category}
                </span>
                <span className="font-mono text-sm font-bold text-foreground">
                  {templateLabel(template, chainId)}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">{template.description}</p>
            </div>

            <div className="rounded border border-border bg-surface p-4">
              <h3 className="mb-3 font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Constructor Arguments
              </h3>
              <div className="space-y-4">
                {template.args.map((a) => (
                  <ArgField
                    key={a.name}
                    arg={a}
                    value={args[a.name] ?? ""}
                    onChange={(v) => setArgs((p) => ({ ...p, [a.name]: v }))}
                    error={argErrors[a.name]}
                  />
                ))}
              </div>
            </div>

            <div className="rounded border border-border bg-surface p-4">
              <h3 className="mb-3 font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Project Label
              </h3>
              <label className="block">
                <span className="font-mono text-xs text-muted-foreground">Project Name</span>
                <input
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder={template.name}
                  className="mt-1 w-full rounded border border-border bg-background px-3 py-2 font-mono text-xs text-foreground placeholder:text-meta focus:border-primary focus:outline-none"
                />
              </label>
              {templateNeedsImage(template) && (
                <div className="mt-3">
                  <span className="font-mono text-xs text-muted-foreground">Project Image</span>
                  <div className="mt-1 flex items-center gap-2">
                    <label className="flex cursor-pointer items-center gap-1.5 rounded border border-border px-3 py-2 font-mono text-xs text-muted-foreground hover:border-primary hover:text-primary">
                      <Upload className="h-3.5 w-3.5" /> Upload Image
                      <input
                        type="file"
                        accept="image/*"
                        onChange={onPickImage}
                        className="hidden"
                      />
                    </label>
                    <input
                      value={imageUrl.startsWith("data:") ? "" : imageUrl}
                      onChange={(e) => setImageUrl(e.target.value)}
                      placeholder="…or paste an image URL"
                      className="flex-1 rounded border border-border bg-background px-3 py-2 font-mono text-xs text-foreground placeholder:text-meta focus:border-primary focus:outline-none"
                    />
                  </div>
                  {imageUrl.trim() && (
                    <img
                      src={imageUrl}
                      alt="Project preview"
                      className="mt-2 h-16 w-16 rounded border border-border object-cover"
                      onError={(e) => (e.currentTarget.style.display = "none")}
                    />
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Preview */}
          <div className="space-y-4 lg:col-span-2">
            <div className="rounded border border-border bg-surface p-4">
              <h3 className="mb-3 font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Deployment Preview
              </h3>
              <dl className="space-y-2 font-mono text-xs">
                <PreviewRow label="Template" value={templateLabel(template, chainId)} />
                <PreviewRow label="Contract" value={template.name} />
                <PreviewRow label="Network" value={`${chain.name} (Chain ${chain.id})`} />
                <PreviewRow label="Compiler" value="Solidity 0.8.20" />
                <PreviewRow
                  label="Est. Gas"
                  value={`~${template.estimatedGas.toLocaleString()} units`}
                />
                <PreviewRow
                  label="Est. Cost"
                  value={
                    <span>
                      {gasCostNative === null
                        ? "reading gas price…"
                        : gasCostNative > 0 && gasCostNative < 0.000001
                          ? `<0.000001 ${nativeSymbol(chain.id)}`
                          : `~${gasCostNative.toFixed(6)} ${nativeSymbol(chain.id)}`}
                    </span>
                  }
                />
                <PreviewRow label="Compiled" value="In-browser (solc)" />
                <PreviewRow label="Registry" value={projectName || template.name} />
              </dl>
            </div>

            <div>
              <div className="mb-1 font-mono text-[10.5px] uppercase tracking-wider text-meta">
                Generated Constructor Call
              </div>
              <CodeBlock
                language="json"
                showLineNumbers={false}
                code={JSON.stringify(
                  Object.fromEntries(
                    template.args.map((a) => [a.name, args[a.name] || `<${a.type}>`]),
                  ),
                  null,
                  2,
                )}
              />
            </div>
          </div>
        </div>
        {/* Phones: the gas note on its own line, Back and Deploy below it, so the
            button keeps its one-line label instead of wrapping into a column. */}
        <div className="flex flex-wrap-reverse items-center justify-between gap-3 border-t border-border bg-surface px-4 py-4 sm:flex-nowrap sm:px-6">
          <button
            onClick={() => setStage("select")}
            className="flex items-center gap-1 rounded border border-border px-3 py-2 font-mono text-xs text-muted-foreground hover:border-primary hover:text-primary"
          >
            <ArrowLeft className="h-3 w-3" /> Back
          </button>
          <div className="flex w-full flex-wrap items-center justify-end gap-3 sm:w-auto sm:flex-nowrap">
            {sponsorEligible ? (
              needsTopup === false ? (
                <span className="flex items-center gap-1.5 font-mono text-[11px] text-meta opacity-60">
                  <input
                    type="checkbox"
                    checked={false}
                    disabled
                    className="h-3.5 w-3.5 rounded border-border"
                  />
                  Gas-free deploy (not needed)
                </span>
              ) : (
                <label className="flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={useSponsor}
                    disabled={needsTopup === null}
                    onChange={(e) => setUseSponsor(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-border"
                  />
                  {needsTopup === null ? "Checking gas requirement…" : "Gas-free deploy"}
                </label>
              )
            ) : (
              onSponsorChain && (
                <span className="font-mono text-[10.5px] text-meta">
                  {sponsorChecking ? "Checking gas sponsorship…" : "Gas-free deploy unavailable"}
                </span>
              )
            )}
            <button
              onClick={startDeploy}
              disabled={!isConnected || (!!template.mainnetOnly && chain.id !== qieMainnet.id)}
              title={isConnected ? undefined : "Connect a wallet to deploy"}
              className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded bg-primary px-5 py-2 font-mono text-xs font-bold text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
            >
              <Rocket className="h-3.5 w-3.5" />
              {isConnected ? "Deploy" : "Connect wallet"}
            </button>
          </div>
        </div>
        <NetworkMismatchModal
          isOpen={mismatchOpen}
          onClose={() => setMismatchOpen(false)}
          switching={switching}
          targetNetwork={chain.name}
          walletNetwork={chainById(walletChainId)?.name ?? `Chain ${walletChainId}`}
          onSwitchNetwork={async () => {
            setSwitching(true);
            try {
              await syncWallet();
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

  /* ─────── STAGE: DEPLOYING ─────── */
  if (stage === "deploying" && template) {
    const hasError = deployLines.some((l) => l.status === "error");
    return (
      <div>
        <PageHeader
          breadcrumb={["DevStation", "LaunchKit", "Deploy", templateLabel(template, chainId)]}
          title="Deploying…"
          subtitle="Step 3 of 3 · Deploy"
        />
        <div className="space-y-4 py-6 px-5 sm:px-8 lg:px-12">
          <TerminalOutput lines={deployLines} instant />
          {hasError && (
            <button
              onClick={() => setStage("configure")}
              className="rounded border border-border px-4 py-2 font-mono text-xs text-muted-foreground hover:border-primary hover:text-primary"
            >
              ← Back to configuration
            </button>
          )}
        </div>
      </div>
    );
  }

  /* ─────── STAGE: SUCCESS ─────── */
  if (stage === "success" && template && deployResult) {
    const envContent = generateEnv(template, deployResult, projectName, config, chain.id);
    const submission = generateSubmission(
      template,
      deployResult,
      projectName,
      chain.name,
      chain.id,
    );

    return (
      <div>
        <PageHeader
          breadcrumb={["DevStation", "LaunchKit", "Deploy", templateLabel(template, chainId)]}
          title="Deployed"
        />
        <div className="space-y-6 py-6 px-5 sm:px-8 lg:px-12">
          {/* Success banner */}
          <div className="rounded border border-success/40 bg-success/5 p-6">
            <div className="flex items-start gap-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-success/15 text-success">
                <Check className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <h2 className="font-mono text-lg font-bold text-success">Contract Deployed</h2>
                <dl className="mt-3 grid grid-cols-1 gap-2 font-mono text-xs sm:grid-cols-2">
                  <SuccessRow label="Project" value={projectName || template.name} />
                  <SuccessRow label="Template" value={templateLabel(template, chainId)} />
                  <SuccessRow label="Contract" value={template.name} />
                  <SuccessRow label="Network" value={`${chain.name} · ${chain.id}`} />
                  <SuccessRow label="Block" value={`#${deployResult.block.toLocaleString()}`} />
                  <SuccessRow
                    label="Address"
                    value={<AddressChip address={deployResult.address} showLabel={false} full />}
                  />
                  <SuccessRow label="Tx Hash" value={<TxHashChip hash={deployResult.txHash} />} />
                </dl>

                {/* Jump-off links, all internal to DevStation: Routebook + explorer */}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Link
                    to="/routebook/$txHash"
                    params={{ txHash: deployResult.txHash }}
                    className="inline-flex items-center gap-1.5 rounded bg-info px-3 py-1.5 font-mono text-xs font-medium text-background hover:bg-info/80"
                  >
                    <Search className="h-3.5 w-3.5" /> Open in Routebook
                  </Link>
                  <Link
                    to="/explorer/$network/tx/$hash"
                    params={{ network: slugForChainId(chain.id), hash: deployResult.txHash }}
                    className="inline-flex items-center gap-1.5 rounded border border-border px-3 py-1.5 font-mono text-xs text-muted-foreground hover:border-primary hover:text-primary"
                  >
                    <Compass className="h-3.5 w-3.5" /> Transaction
                  </Link>
                  <Link
                    to="/explorer/$network/address/$hash"
                    params={{ network: slugForChainId(chain.id), hash: deployResult.address }}
                    className="inline-flex items-center gap-1.5 rounded border border-border px-3 py-1.5 font-mono text-xs text-muted-foreground hover:border-primary hover:text-primary"
                  >
                    <Compass className="h-3.5 w-3.5" /> Contract
                  </Link>
                  <Link
                    to="/hackathons"
                    search={carryParams({
                      chainId: chain.id,
                      contract: deployResult.address,
                      title: clip(projectName || templateLabel(template, chainId), 120),
                      description: clip(template.description, 2000),
                    })}
                    className="inline-flex items-center gap-1.5 rounded border border-border px-3 py-1.5 font-mono text-xs text-muted-foreground hover:border-primary hover:text-primary"
                  >
                    <Flag className="h-3.5 w-3.5" /> Submit to a hackathon
                  </Link>
                </div>
              </div>
            </div>
          </div>

          {/* Auto source-verification, with a link into the DevStation explorer.
              Uses the standard-input path (exact solc input) so contracts with
              imports verify too; falls back to flattened source if unavailable. */}
          <VerifyCard
            chainId={chain.id}
            address={deployResult.address as `0x${string}`}
            contractName={template.name}
            sourceCode={template.solidity}
            compilerVersion="0.8.20"
            optimization={false}
            optimizationRuns={200}
            standardJsonInput={verifyMeta?.standardJsonInput}
            qualifiedContractName={verifyMeta?.qualifiedName}
            constructorArgs={verifyMeta?.constructorArgs}
          />

          {/* Try it straight away: every function as a form. */}
          {verifyMeta?.abi && verifyMeta.abi.length > 0 && (
            <div className="rounded border border-border bg-surface p-3">
              <h3 className="mb-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Try your contract
              </h3>
              <ContractInteractor
                contractAddress={deployResult.address as `0x${string}`}
                abi={verifyMeta.abi}
                chainId={chain.id}
              />
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-3">
            {/* ENV */}
            <ResultCard
              title=".env file"
              action={
                <button
                  onClick={() => download(envContent, ".env")}
                  className="flex items-center gap-1 rounded bg-primary px-3 py-1.5 font-mono text-xs text-primary-foreground hover:bg-primary-hover"
                >
                  <Download className="h-3 w-3" /> Download
                </button>
              }
            >
              <CodeBlock
                code={envContent}
                language="env"
                maxHeight="220px"
                showLineNumbers={false}
              />
            </ResultCard>

            {/* Submission */}
            <ResultCard
              title="Hackathon submission"
              action={
                <button
                  onClick={async () => {
                    if (await copyText(submission)) toast.success("Submission copied to clipboard");
                  }}
                  className="flex items-center gap-1 rounded border border-primary px-3 py-1.5 font-mono text-xs text-primary hover:bg-primary/10"
                  title="Pre-filled from your deployment. Add your GitHub and demo URL."
                >
                  <Copy className="h-3 w-3" /> Copy
                </button>
              }
            >
              <CodeBlock
                code={submission}
                language="env"
                maxHeight="220px"
                showLineNumbers={false}
              />
            </ResultCard>

            {/* Routebook */}
            <ResultCard
              title="Routebook"
              action={
                <Link
                  to="/routebook/$txHash"
                  params={{ txHash: deployResult.txHash }}
                  className="flex items-center gap-1 rounded bg-info px-3 py-1.5 font-mono text-xs text-background hover:bg-info/80"
                >
                  Open <ArrowRight className="h-3 w-3" />
                </Link>
              }
            >
              <div className="space-y-2 rounded border border-border bg-background p-3 font-mono text-xs">
                <div className="text-muted-foreground">
                  → <span className="text-primary">{template.name}</span>.deploy()
                </div>
                <div className="ml-3 text-muted-foreground">
                  → <span className="text-info">ContractLabelRegistry</span>.register(...)
                </div>
                <div className="ml-3 text-muted-foreground">
                  → <span className="text-info">ProjectRegistry</span>.record(...)
                </div>
                <div className="text-success">✓ Success</div>
              </div>
            </ResultCard>
          </div>

          <div className="flex justify-end gap-2">
            <Link
              to="/launchkit/projects"
              className="rounded border border-border px-4 py-2 font-mono text-xs text-muted-foreground hover:border-primary hover:text-primary"
            >
              My projects
            </Link>
            <button
              onClick={() => {
                setStage("select");
                setTemplateId(null);
                setArgs({});
                setDeployResult(null);
                setVerifyMeta(null);
              }}
              className="rounded bg-primary px-4 py-2 font-mono text-xs font-medium text-primary-foreground hover:bg-primary-hover"
            >
              Deploy Another
            </button>
          </div>
        </div>
      </div>
    );
  }

  return null;
}

/* ─────── components ─────── */

function ArgField({
  arg,
  value,
  onChange,
  error,
}: {
  arg: ConstructorArg;
  value: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  if (arg.type === "bool") {
    const v = value === "true";
    return (
      <div>
        <Label arg={arg} />
        <button
          type="button"
          onClick={() => onChange(v ? "false" : "true")}
          className={`mt-1 inline-flex h-6 w-11 items-center rounded-full border border-border ${
            v ? "bg-primary" : "bg-background"
          }`}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full bg-foreground transition ${
              v ? "translate-x-6" : "translate-x-1"
            }`}
          />
        </button>
        {error && <ArgError>{error}</ArgError>}
      </div>
    );
  }

  if (arg.type === "address[]" || arg.type === "uint[]") {
    const items = value ? value.split(",") : [""];
    const update = (i: number, v: string) => {
      const next = [...items];
      next[i] = v;
      onChange(next.join(","));
    };
    return (
      <div>
        <Label arg={arg} />
        <div className="mt-1 space-y-1.5">
          {items.map((it, i) => (
            <div key={i} className="flex gap-2">
              <input
                value={it}
                onChange={(e) => update(i, e.target.value)}
                placeholder={arg.type === "address[]" ? "0x..." : "0"}
                className="flex-1 rounded border border-border bg-background px-3 py-1.5 font-mono text-xs text-foreground placeholder:text-meta focus:border-primary focus:outline-none"
              />
              {items.length > 1 && (
                <button
                  type="button"
                  onClick={() => onChange(items.filter((_, j) => j !== i).join(","))}
                  className="rounded border border-border px-2 font-mono text-xs text-meta hover:border-danger hover:text-danger"
                >
                  ×
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={() => onChange([...items, ""].join(","))}
            className="font-mono text-[11px] text-primary hover:underline"
          >
            + Add item
          </button>
        </div>
        {error && <ArgError>{error}</ArgError>}
      </div>
    );
  }

  return (
    <div>
      <Label arg={arg} />
      <input
        type={arg.type === "uint" ? "number" : "text"}
        value={value}
        onChange={(e) => {
          let v = e.target.value;
          if (arg.uppercase) v = v.toUpperCase();
          if (arg.maxLength) v = v.slice(0, arg.maxLength);
          onChange(v);
        }}
        placeholder={arg.placeholder}
        className="mt-1 w-full rounded border border-border bg-background px-3 py-2 font-mono text-xs text-foreground placeholder:text-meta focus:border-primary focus:outline-none"
      />
      {error && <ArgError>{error}</ArgError>}
    </div>
  );
}

function Label({ arg }: { arg: ConstructorArg }) {
  return (
    <label className="flex items-center justify-between font-mono text-xs text-foreground">
      <span className="inline-flex items-center gap-1">
        {arg.label}
        {arg.helper && (
          <span title={arg.helper} aria-label={arg.helper} className="text-meta">
            <Info className="h-3 w-3" />
          </span>
        )}
      </span>
      <span className="text-[10.5px] text-meta">{arg.type}</span>
    </label>
  );
}

function ArgError({ children }: { children: React.ReactNode }) {
  return <p className="mt-1 font-mono text-[10.5px] text-danger">{children}</p>;
}

function PreviewRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-meta">{label}</dt>
      <dd className="text-right text-foreground">{value}</dd>
    </div>
  );
}

function SuccessRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-success/20 pb-1 last:border-0">
      <span className="text-meta">{label}</span>
      <span className="text-foreground">{value}</span>
    </div>
  );
}

function ResultCard({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col rounded border border-border bg-surface">
      <div className="border-b border-border px-4 py-2.5">
        <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {title}
        </h3>
      </div>
      <div className="flex-1 p-4">{children}</div>
      {action && <div className="border-t border-border px-4 py-3">{action}</div>}
    </div>
  );
}

/* ─────── helpers ─────── */

interface ChainCfg {
  rpcUrl: string;
  explorerUrl: string;
  name: string;
}

function generateEnv(
  template: Template,
  result: { address: string; txHash: string; block: number },
  projectName: string,
  config: ChainCfg,
  chainId: number,
) {
  return `# Generated by DevStation
# Project: ${projectName || template.name}
# Template: ${template.name}

RPC_URL=${config.rpcUrl}
CHAIN_ID=${chainId}
EXPLORER=${devstationExplorerBase(slugForChainId(chainId))}

CONTRACT_ADDRESS=${result.address}
DEPLOY_TX_HASH=${result.txHash}
DEPLOY_BLOCK=${result.block}
`;
}

function generateSubmission(
  template: Template,
  result: { address: string; txHash: string; block: number },
  projectName: string,
  networkName: string,
  chainId: number,
) {
  return `Project Name: ${projectName || template.name}
Template: ${template.name}
Network: ${networkName} (Chain ${chainId})
Contract: ${result.address}
Tx Hash: ${result.txHash}
Block: ${result.block}
Explorer: ${devstationExplorerBase(slugForChainId(chainId))}/address/${result.address}

GitHub: <add your repo URL>
Demo: <add your demo URL>
Description: <one paragraph about your project>
`;
}

function download(content: string, filename: string) {
  const blob = new Blob([content], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Where an argument's suggested value comes from, if anywhere. Ownership
 *  arguments default to the connected wallet (see handleSelectTemplate). */
function argSource(a: Template["args"][number]): ArgDefaultSource | undefined {
  return a.defaultFrom ?? (a.name === "initialOwner_" ? "wallet" : undefined);
}
