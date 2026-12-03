import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useAccount } from "wagmi";
import { Cpu, ExternalLink, Link2, Rocket, Trophy, X } from "lucide-react";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { getVerificationStatus } from "@/lib/api/verify.functions";
import { formatDistanceToNow } from "date-fns";
import { PageHeader } from "@/components/shared/PageHeader";
import { AddressChip } from "@/components/shared/AddressChip";
import { TxHashChip } from "@/components/shared/TxHashChip";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { ContractInteractor } from "@/components/editor/ContractInteractor";
import { useProjects, type DeployedProject } from "@/lib/data/projects";
import { deriveReputation, reputationSummary, TIER_LABEL } from "@/lib/reputation";
import { chainConfig } from "@/lib/chains";
import { generateSubmission } from "@/lib/submission";
import { devstationExplorerBase } from "@/lib/explorer/network";
import { getTemplate } from "@/lib/data/templates";
import { slugForChainId } from "@/lib/explorer/network";
import { VerifyButton } from "@/components/deploy/VerifyButton";
import { ManualVerify } from "@/components/deploy/ManualVerify";
import { useProjectRegistry } from "@/hooks/useProjectRegistry";
import { useActiveChain } from "@/hooks/useActiveChain";
import { qieMainnet } from "@/lib/chains";
import { txErrorMessage } from "@/lib/web3/tx-error";
import { copyText } from "@/lib/clipboard";
import { DialogPanel } from "@/components/shared/Dialog";

export const Route = createFileRoute("/launchkit/projects")({
  head: () => ({ meta: [{ title: "My Projects: DevStation" }] }),
  component: ProjectsPage,
});

function ProjectsPage() {
  const { address, isConnected } = useAccount();
  const storeProjects = useProjects((s) => s.projects);
  const remove = useProjects((s) => s.remove);
  const {
    deployments: registryProjects,
    onChain,
    registerOnChain,
    isRegistered,
  } = useProjectRegistry();
  const { chainId } = useActiveChain();
  const [selected, setSelected] = useState<DeployedProject | null>(null);
  const [interact, setInteract] = useState<DeployedProject | null>(null);
  const [registering, setRegistering] = useState(false);

  const handleRegister = async (p: DeployedProject) => {
    setRegistering(true);
    try {
      await registerOnChain({
        contractAddress: p.address,
        templateId: p.templateId,
        projectName: p.name,
        // The contract's own network, not whichever one is selected now.
        network: chainConfig(p.chainId ?? chainId).name,
        txHash: p.txHash,
        chainId: p.chainId ?? chainId,
      });
      toast.success("Linked to DevStation registry onchain");
    } catch (e) {
      toast.error(txErrorMessage(e, "Registration failed"));
    } finally {
      setRegistering(false);
    }
  };

  // Per-wallet only: local deployments made by the connected wallet (legacy
  // untagged records are treated as the current user's), merged with the
  // wallet-scoped onchain registry list, deduped by txHash.
  const myLocal = address
    ? storeProjects.filter((p) => !p.deployer || p.deployer.toLowerCase() === address.toLowerCase())
    : [];
  const seen = new Set(myLocal.map((p) => p.txHash));
  const extra = registryProjects
    .filter((p) => !seen.has(p.txHash))
    .map(
      (p): DeployedProject => ({
        id: p.id,
        name: p.name,
        templateId: p.templateId,
        templateName: p.templateName,
        address: p.address,
        txHash: p.txHash,
        blockNumber: p.blockNumber,
        deployedAt: p.deployedAt,
        status: p.status,
        constructorArgs: p.constructorArgs,
        abi: p.abi,
        chainId: p.chainId,
      }),
    );
  const rawProjects = [...extra, ...myLocal];

  // VERIFIED is the explorer's answer, asked per contract, never assumed.
  // Everything used to be shown, and copied into submissions, as verified.
  const verifiedQuery = useQuery({
    queryKey: [
      "projects-verified",
      rawProjects.map((p) => `${p.chainId ?? chainId}:${p.address}`).join(","),
    ],
    enabled: rawProjects.length > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const results = await Promise.all(
        rawProjects.slice(0, 50).map(async (p) => {
          try {
            const r = await getVerificationStatus({
              data: { chainId: p.chainId ?? chainId, address: p.address },
            });
            return r.verified ? p.address.toLowerCase() : null;
          } catch {
            return null;
          }
        }),
      );
      return new Set(results.filter((a): a is string => !!a));
    },
  });
  const projects = rawProjects.map((p) => ({
    ...p,
    status:
      p.status === "FAILED" || p.status === "PENDING"
        ? p.status
        : verifiedQuery.data?.has(p.address.toLowerCase())
          ? ("VERIFIED" as const)
          : ("DEPLOYED" as const),
  }));

  // A pure read over the deployments already fetched: no extra request, and
  // nothing that is not on chain. chainId is the network dimension; there is
  // no `network` field on DeployedProject.
  const reputation = deriveReputation(
    projects.map((p) => ({
      contractAddress: p.address,
      templateId: p.templateId ?? "",
      projectName: p.name ?? "",
      network: p.chainId ? chainConfig(p.chainId).name : "",
      deployedAt: p.deployedAt ?? 0,
      txHash: p.txHash ?? "",
    })),
  );

  // Reachable any time, not only on the screen you saw right after deploying.
  const copySubmission = async () => {
    const text = generateSubmission({
      projectName: projects[0]?.name ?? "",
      developer: address ?? "",
      entries: projects.map((p) => ({
        contractAddress: p.address,
        templateId: p.templateId ?? "",
        projectName: p.name ?? "",
        network: p.chainId ? chainConfig(p.chainId).name : "",
        deployedAt: p.deployedAt ?? 0,
        txHash: p.txHash ?? "",
        verified: p.status === "VERIFIED",
        explorerUrl: p.chainId
          ? `${devstationExplorerBase(slugForChainId(p.chainId))}/address/${p.address}`
          : undefined,
      })),
    });
    if (await copyText(text)) {
      toast.success("Submission copied: fill in the repo, demo and description");
    }
  };

  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "LaunchKit", "Projects"]}
        title="My Projects"
        action={
          <Link
            to="/launchkit/deploy"
            className="flex items-center gap-1.5 rounded bg-primary px-3 py-1.5 font-mono text-xs font-medium text-primary-foreground hover:bg-primary-hover"
          >
            <Rocket className="h-3.5 w-3.5" /> Deploy
          </Link>
        }
      />

      <div className="py-6 px-5 sm:px-8 lg:px-12">
        {onChain && (
          <div className="mb-3 flex items-center gap-1.5 font-mono text-[10.5px] text-success">
            <span className="h-1.5 w-1.5 rounded-full bg-success" /> On-chain registry
          </div>
        )}
        {isConnected && projects.length > 0 && (
          <div className="mb-4 rounded border border-border bg-surface p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded border border-primary/50 bg-primary/10 px-2 py-0.5 font-mono text-[10.5px] font-medium text-primary">
                {TIER_LABEL[reputation.tier]}
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {reputationSummary(reputation)}
              </span>
            </div>
            <button
              onClick={copySubmission}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded border border-primary px-2 py-1 font-mono text-[10.5px] text-primary hover:bg-primary/10"
            >
              <Trophy className="h-3 w-3" /> Copy hackathon submission
            </button>
          </div>
        )}

        {!isConnected ? (
          <div className="rounded border border-border bg-surface p-10 text-center">
            <p className="font-mono text-xs text-meta">Connect a wallet</p>
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded border border-border bg-surface p-10 text-center">
            <p className="font-mono text-xs text-meta">No deployments yet</p>
            <Link
              to="/launchkit/marketplace"
              className="mt-3 inline-block font-mono text-xs text-primary hover:underline"
            >
              Deploy one →
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto rounded border border-border bg-surface">
            <table className="w-full min-w-[720px] font-mono text-xs">
              <thead>
                <tr className="border-b border-border bg-surface-2 text-meta">
                  <th className="px-3 py-2 text-left font-normal uppercase tracking-wider text-[10.5px]">
                    Name
                  </th>
                  <th className="px-3 py-2 text-left font-normal uppercase tracking-wider text-[10.5px]">
                    Template
                  </th>
                  <th className="px-3 py-2 text-left font-normal uppercase tracking-wider text-[10.5px]">
                    Address
                  </th>
                  <th className="px-3 py-2 text-left font-normal uppercase tracking-wider text-[10.5px]">
                    Deployed
                  </th>
                  <th className="px-3 py-2 text-left font-normal uppercase tracking-wider text-[10.5px]">
                    Status
                  </th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {projects.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => setSelected(p)}
                    className="cursor-pointer border-b border-border transition last:border-0 hover:bg-surface-2"
                  >
                    <td className="px-3 py-2.5 text-foreground">
                      <span className="flex items-center gap-2">
                        {p.name}
                        <NetworkBadge chainId={p.chainId} />
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-muted-foreground">{p.templateName}</td>
                    <td className="px-3 py-2.5">
                      <AddressChip address={p.address} showLabel={false} />
                    </td>
                    <td
                      className="px-3 py-2.5 text-muted-foreground"
                      title={new Date(p.deployedAt).toUTCString()}
                    >
                      {formatDistanceToNow(p.deployedAt, { addSuffix: true })}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge kind={p.status} />
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-3">
                        {p.abi && p.abi.length > 0 && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setInteract(p);
                            }}
                            className="flex items-center gap-1 font-mono text-info hover:underline"
                          >
                            <Cpu className="h-3 w-3" /> Interact
                          </button>
                        )}
                        <Link
                          to="/routebook/$txHash"
                          params={{ txHash: p.txHash }}
                          onClick={(e) => e.stopPropagation()}
                          className="font-mono text-primary hover:underline"
                        >
                          Inspect →
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Detail panel */}
      {selected && (
        <div className="fixed inset-0 z-50 flex">
          <div
            className="flex-1 bg-background/60 backdrop-blur-sm"
            onClick={() => setSelected(null)}
          />
          <DialogPanel
            as="aside"
            onClose={() => setSelected(null)}
            labelledBy="project-details-title"
            className="w-full max-w-md overflow-y-auto border-l border-border bg-surface p-6"
          >
            <div className="mb-4 flex items-start justify-between">
              <div>
                <div className="font-mono text-[10.5px] uppercase tracking-wider text-meta">
                  Project
                </div>
                <h2
                  id="project-details-title"
                  className="font-mono text-lg font-bold text-foreground"
                >
                  {selected.name}
                </h2>
              </div>
              <button
                aria-label="Close the details"
                onClick={() => setSelected(null)}
                className="rounded p-1 text-meta hover:text-foreground"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>

            <dl className="space-y-3 font-mono text-xs">
              <Field label="Template">{selected.templateName}</Field>
              <Field label="Status">
                <StatusBadge kind={selected.status} />
              </Field>
              <Field label="Contract Address">
                <AddressChip address={selected.address} showLabel={false} full />
              </Field>
              <Field label="Tx Hash">
                <TxHashChip hash={selected.txHash} />
              </Field>
              <Field label="Block">#{selected.blockNumber.toLocaleString()}</Field>
              <Field label="Deployed">{new Date(selected.deployedAt).toUTCString()}</Field>
            </dl>

            <div className="mt-6">
              <h3 className="mb-2 font-mono text-[10.5px] uppercase tracking-wider text-meta">
                Constructor Arguments
              </h3>
              <div className="rounded border border-border bg-background p-3 font-mono text-xs">
                {Object.entries(selected.constructorArgs).map(([k, v]) => (
                  <div key={k} className="flex gap-3 py-0.5">
                    <span className="text-meta">{k}:</span>
                    <span className="break-all text-code">{v}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-6 flex flex-col gap-2">
              {/* Verify source on the QIE explorer. Prefer the stored standard-
                  JSON (works for any contract, incl. OZ imports); fall back to a
                  built-in template's source; else offer a manual paste flow. */}
              {(() => {
                const vChain = selected.chainId ?? chainId;
                const addr = selected.address as `0x${string}`;
                if (selected.standardJsonInput && selected.qualifiedName) {
                  return (
                    <VerifyButton
                      chainId={vChain}
                      address={addr}
                      contractName={selected.qualifiedName}
                      sourceCode=""
                      compilerVersion={selected.compilerVersion ?? "0.8.20"}
                      standardJsonInput={selected.standardJsonInput}
                      qualifiedContractName={selected.qualifiedName}
                      constructorArgs={selected.constructorArgsEncoded as `0x${string}` | undefined}
                    />
                  );
                }
                const tmpl = getTemplate(selected.templateId);
                if (tmpl) {
                  return (
                    <VerifyButton
                      chainId={vChain}
                      address={addr}
                      contractName={tmpl.name}
                      sourceCode={tmpl.solidity}
                    />
                  );
                }
                // Legacy record with no stored source: let the user paste it.
                return (
                  <ManualVerify
                    chainId={vChain}
                    address={addr}
                    defaultCompilerVersion={selected.compilerVersion}
                  />
                );
              })()}
              {/* Link to the onchain registry if this deploy isn't recorded yet */}
              {onChain && !isRegistered(selected) && (
                <button
                  onClick={() => handleRegister(selected)}
                  disabled={registering}
                  className="flex items-center justify-center gap-2 rounded border border-info bg-info/10 px-3 py-2 font-mono text-xs font-medium text-info hover:bg-info/20 disabled:opacity-50"
                  title="Record this deployment in DevStation's onchain ProjectRegistry"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  {registering ? "Linking…" : "Register onchain"}
                </button>
              )}
              <Link
                to="/routebook/$txHash"
                params={{ txHash: selected.txHash }}
                className="flex items-center justify-center gap-2 rounded bg-primary px-3 py-2 font-mono text-xs font-medium text-primary-foreground hover:bg-primary-hover"
              >
                Inspect in Routebook
              </Link>
              <Link
                to="/explorer/$network/address/$hash"
                params={{
                  network: slugForChainId(selected.chainId ?? chainId),
                  hash: selected.address,
                }}
                className="flex items-center justify-center gap-2 rounded border border-border px-3 py-2 font-mono text-xs text-muted-foreground hover:border-primary hover:text-primary"
              >
                Open on DevStation Explorer <ExternalLink className="h-3 w-3" />
              </Link>
              <Link
                to="/hackathons"
                search={{ chainId: selected.chainId ?? chainId, contract: selected.address }}
                className="flex items-center justify-center gap-2 rounded border border-border px-3 py-2 font-mono text-xs text-muted-foreground hover:border-primary hover:text-primary"
              >
                Submit to a hackathon
              </Link>
              <button
                onClick={() => {
                  remove(selected.id);
                  setSelected(null);
                }}
                className="rounded border border-border px-3 py-2 font-mono text-xs text-muted-foreground hover:border-danger hover:text-danger"
              >
                Remove from History
              </button>
            </div>
          </DialogPanel>
        </div>
      )}
      {/* Interact panel */}
      {interact && (
        <div className="fixed inset-0 z-50 flex">
          <div
            className="flex-1 bg-background/60 backdrop-blur-sm"
            onClick={() => setInteract(null)}
          />
          <DialogPanel
            as="aside"
            onClose={() => setInteract(null)}
            labelledBy="project-interact-title"
            className="w-full max-w-md overflow-y-auto border-l border-border bg-surface p-5"
          >
            <div className="mb-4 flex items-start justify-between">
              <div>
                <div className="font-mono text-[10.5px] uppercase tracking-wider text-meta">
                  Interact
                </div>
                <h2
                  id="project-interact-title"
                  className="font-mono text-lg font-bold text-foreground"
                >
                  {interact.name}
                </h2>
                <AddressChip address={interact.address} showLabel={false} full />
              </div>
              <button
                aria-label="Close"
                onClick={() => setInteract(null)}
                className="rounded p-1 text-meta hover:text-foreground"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            {interact.abi && interact.abi.length > 0 ? (
              <ContractInteractor
                contractAddress={interact.address as `0x${string}`}
                abi={interact.abi}
                chainId={interact.chainId ?? chainId}
              />
            ) : (
              <p className="font-mono text-xs text-meta">No ABI stored for this contract</p>
            )}
          </DialogPanel>
        </div>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[10.5px] uppercase tracking-wider text-meta">{label}</dt>
      <dd className="mt-0.5 text-foreground">{children}</dd>
    </div>
  );
}

// Network the project was deployed to (from its stored chainId; defaults to
// testnet for records without one). Shown regardless of the selected network.
function NetworkBadge({ chainId }: { chainId?: number }) {
  const mainnet = chainId === qieMainnet.id;
  return (
    <span
      className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] uppercase tracking-wider ${
        mainnet ? "bg-info/15 text-info" : "bg-warning/15 text-warning"
      }`}
    >
      {mainnet ? "Mainnet" : "Testnet"}
    </span>
  );
}
