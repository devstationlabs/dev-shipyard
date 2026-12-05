import { useMemo, useState } from "react";
import { createFileRoute, Link, useNavigate, Navigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { toast } from "sonner";
import {
  AppWindow,
  BadgeCheck,
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Gift,
  Loader2,
  Lock,
  Rocket,
  Share2,
  ShoppingBag,
  Store,
  Upload,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { CodeBlock } from "@/components/shared/CodeBlock";
import { EmptyState, KindBadge, NetworkBadge, PriceTag } from "@/components/marketplace/ui";
import { getTemplate, templateLabel } from "@/lib/data/templates";
import { paidListingFor } from "@/lib/marketplace/paid";
import { applyTerminology } from "@/lib/terminology";

import { useNetworkPref } from "@/lib/active-chain";
import { useEditorIntake } from "@/lib/editor-intake";
import { useProjects } from "@/lib/appgen/projects";
import { useMarketplace, type MarketListing } from "@/hooks/useMarketplace";
import {
  useMainnetOnlyListings,
  useMarketplaceStats,
  useRecordActivity,
} from "@/hooks/useMarketplaceStats";
import { useTemplateRegistry } from "@/hooks/useTemplateRegistry";
import { useTemplateDeploys } from "@/hooks/useTemplateDeploys";
import type { Bundle } from "@/lib/marketplace/bundle";
import {
  formatAmount,
  formatPrice,
  listingId,
  parseListingId,
  parsePrice,
  splitSale,
} from "@/lib/marketplace/listing";
import { BuilderName } from "@/components/builder/BuilderName";
import { GettingStarted } from "@/components/marketplace/GettingStarted";
import { skillNameFromPaths } from "@/lib/marketplace/skill-install";
import { getOfficialListing, type OfficialListing } from "@/lib/data/marketplace/official";
import { officialFiles } from "@/lib/data/marketplace/official-files";
import { downloadZip } from "@/lib/appgen/zip";
import { txErrorMessage } from "@/lib/web3/tx-error";
import { networkFullName, switchLabel } from "@/lib/marketplace/networks";
import {
  PER_DEPLOY_NOTE,
  perDeployCompileProblem,
  solcVersionForPragma,
} from "@/lib/marketplace/per-deploy";
import { compile, DEFAULT_SOLC_VERSION } from "@/lib/compiler";
import { Loading } from "@/components/shared/Loading";
import { useCopy } from "@/hooks/useCopy";

export const Route = createFileRoute("/launchkit/marketplace/$listingId")({
  head: () => ({ meta: [{ title: "Listing: DevStation Marketplace" }] }),
  component: ListingPage,
});

function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.split("/").pop() || filename;
  a.click();
  URL.revokeObjectURL(url);
}

function languageOf(path: string) {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "sol") return "solidity";
  if (ext === "md") return "markdown";
  if (["ts", "tsx", "js", "jsx", "json", "css", "html"].includes(ext)) return ext;
  return "text";
}

function ListingPage() {
  const { listingId } = Route.useParams();
  const parsed = parseListingId(listingId);

  if (!parsed) {
    return (
      <Shell title="Listing">
        <EmptyState icon={Store} title="No such listing" action={<BackLink />} />
      </Shell>
    );
  }
  if (parsed.source === "builtin") {
    const paid = paidListingFor(parsed.key);
    if (paid)
      return (
        <Navigate to="/launchkit/marketplace/$listingId" params={{ listingId: paid }} replace />
      );
    const official = getOfficialListing(parsed.key);
    if (official) return <OfficialListingView item={official} />;
    return <BuiltinListing slug={parsed.key} />;
  }
  if (parsed.source === "legacy") return <LegacyListing id={parsed.key} />;
  // The id names the listing's network (m-<n> is Mainnet, as every older link
  // meant): it is read, bought and tipped there, whatever network the console
  // is showing.
  return <MarketListingPage id={parsed.key} chainId={parsed.chainId} />;
}

function Shell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "Marketplace", title]}
        title={title}
        subtitle={subtitle}
      />
      <div className="px-5 py-6 sm:px-8 lg:px-12">{children}</div>
    </div>
  );
}

function BackLink() {
  return (
    <Link to="/launchkit/marketplace" className="font-mono text-xs text-primary hover:underline">
      Back to marketplace
    </Link>
  );
}

function ShareButton() {
  const { copied, copy } = useCopy();
  return (
    <button
      onClick={() => void copy(window.location.href)}
      className="inline-flex items-center justify-center gap-1.5 rounded border border-border px-3 py-2 font-mono text-xs text-muted-foreground transition hover:border-primary hover:text-primary"
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Share2 className="h-3.5 w-3.5" />}
      {copied ? "Link copied" : "Share"}
    </button>
  );
}

function Panel({ children }: { children: React.ReactNode }) {
  return <div className="rounded-lg border border-border bg-surface p-4">{children}</div>;
}

function MetaRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 font-mono text-xs">
      <span className="text-meta">{label}</span>
      <span className="truncate text-foreground">{value}</span>
    </div>
  );
}

/** Tips, clones and downloads for one listing. A dash means the source did
 *  not answer, which is not the same as nobody having done it. Tips are read
 *  from the listing's own network when it has one. */
function StatRows({
  id,
  tippable = false,
  chainId,
}: {
  id: string;
  tippable?: boolean;
  chainId?: number;
}) {
  const { data } = useMarketplaceStats(chainId);
  const show = (n: number | undefined, available: boolean | undefined) =>
    !data ? "…" : available ? (n ?? 0) : "–";
  const s = data?.listings[id];
  // A count of zero is left out: only what has happened is shown.
  const row = (label: string, n: number | undefined, available: boolean | undefined) =>
    data && available && !n ? null : (
      <MetaRow key={label} label={label} value={show(n, available)} />
    );
  return (
    <>
      {tippable && row("Tips", s?.tips, data?.tipsAvailable)}
      {row("Clones", s?.clones, data?.activityAvailable)}
      {row("Downloads", s?.downloads, data?.activityAvailable)}
    </>
  );
}

// --- built-in -------------------------------------------------------------

function BuiltinListing({ slug }: { slug: string }) {
  const chainId = useNetworkPref((s) => s.preferredChainId);
  const navigate = useNavigate();
  const setPending = useEditorIntake((s) => s.setPending);
  const { counts } = useTemplateDeploys();
  const tpl = getTemplate(slug);
  const record = useRecordActivity();

  if (!tpl) {
    return (
      <Shell title="Listing">
        <EmptyState icon={Store} title="No such template" action={<BackLink />} />
      </Shell>
    );
  }
  const name = templateLabel(tpl, chainId);
  return (
    <Shell title={name} subtitle={applyTerminology(tpl.description, chainId)}>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Panel>
            <div className="flex flex-wrap items-center gap-2">
              <KindBadge kind="template" />
              <span
                className="inline-flex items-center gap-1 font-mono text-[10.5px] uppercase text-success"
                title="Ships with DevStation. Not a third-party audit."
              >
                <BadgeCheck className="h-3 w-3" /> Official
              </span>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              {applyTerminology(tpl.longDescription, chainId)}
            </p>
          </Panel>
          <CodeBlock code={tpl.solidity} language="solidity" maxHeight="560px" />
        </div>
        <aside className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <Panel>
            <PriceTag
              item={{ price: 0n, currency: "QIE", model: "one-time" }}
              className="text-base"
            />
            <div className="mt-4 grid gap-2">
              <Link
                to="/launchkit/deploy"
                search={{ template: tpl.id }}
                className="inline-flex items-center justify-center gap-2 rounded bg-primary px-3 py-2 font-mono text-xs font-bold text-primary-foreground hover:bg-primary-hover"
              >
                <Rocket className="h-3.5 w-3.5" /> Deploy
              </Link>
              <button
                onClick={() => {
                  record(listingId("builtin", tpl.id), "clone");
                  setPending(`${tpl.name}.sol`, tpl.solidity);
                  void navigate({ to: "/launchkit/editor" });
                }}
                className="inline-flex items-center justify-center gap-2 rounded border border-border px-3 py-2 font-mono text-xs text-foreground hover:border-primary hover:text-primary"
              >
                <Code2 className="h-3.5 w-3.5" /> Open in Editor
              </button>
              <ShareButton />
            </div>
            <div className="mt-4 border-t border-border pt-3">
              <MetaRow label="Contract" value={tpl.name} />
              <MetaRow label="Deploys" value={(counts[tpl.id] ?? tpl.deployCount).toString()} />
              <StatRows id={listingId("builtin", tpl.id)} />
              <MetaRow label="Constructor args" value={tpl.args.length} />
              <MetaRow label="Version" value={tpl.version} />
            </div>
          </Panel>
        </aside>
      </div>
    </Shell>
  );
}

// --- legacy TemplateRegistry ------------------------------------------------

// --- official apps, skills and UI kits ----------------------------------------

function OfficialListingView({ item }: { item: OfficialListing }) {
  const navigate = useNavigate();
  const projects = useProjects();
  const { address } = useAccount();
  const [openFile, setOpenFile] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { data: files, isLoading } = useQuery({
    queryKey: ["marketplace", "official-files", item.slug],
    staleTime: Infinity,
    queryFn: () => officialFiles(item.slug),
  });
  const paths = useMemo(() => (files ? Object.keys(files).sort() : []), [files]);
  const shown =
    openFile ?? paths.find((p) => /(^|\/)(SKILL|README)\.md$/.test(p)) ?? paths[0] ?? null;
  const zipName = `${item.skillName ?? item.slug}.zip`;
  const record = useRecordActivity();
  const statId = listingId("builtin", item.slug);

  const clone = async () => {
    if (!files) return;
    setBusy("clone");
    try {
      projects.hydrate();
      const projectId = projects.create(item.name, address ?? null);
      projects.update(projectId, { files });
      record(statId, "clone");
      toast.success("Cloned into your apps");
      void navigate({ to: "/launchkit/apps/$id", params: { id: projectId } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not clone it.");
    } finally {
      setBusy(null);
    }
  };

  const download = async () => {
    if (!files) return;
    setBusy("zip");
    try {
      await downloadZip(files, zipName);
      record(statId, "download");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Shell title={item.name} subtitle={item.description}>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Panel>
            <div className="flex flex-wrap items-center gap-2">
              <KindBadge kind={item.kind} />
              <span
                className="inline-flex items-center gap-1 font-mono text-[10.5px] uppercase text-success"
                title="Ships with DevStation. Not a third-party audit."
              >
                <BadgeCheck className="h-3 w-3" /> Official
              </span>
              <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10.5px] uppercase text-muted-foreground">
                {item.category}
              </span>
            </div>
            <div className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
              {item.readme}
            </div>
            <div className="mt-3 flex flex-wrap gap-1">
              {item.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground"
                >
                  {tag}
                </span>
              ))}
            </div>
          </Panel>

          <GettingStarted kind={item.kind} steps={item.gettingStarted} skillName={item.skillName} />

          <div className="rounded-lg border border-border bg-surface">
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
              <span className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
                What you get
              </span>
              <span className="font-mono text-[11px] text-meta">
                {files ? `${paths.length} files` : ""}
              </span>
            </div>
            {isLoading || !files ? (
              <Loading label="Loading files" />
            ) : (
              <div className="grid md:grid-cols-[220px_1fr]">
                <ul className="max-h-[520px] overflow-auto border-b border-border p-2 md:border-b-0 md:border-r">
                  {paths.map((path) => (
                    <li key={path}>
                      <button
                        onClick={() => setOpenFile(path)}
                        className={`w-full truncate rounded px-2 py-1 text-left font-mono text-[11px] ${shown === path ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                      >
                        {path}
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="min-w-0 p-3">
                  {shown && (
                    <>
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[11px] text-foreground">
                          {shown}
                        </span>
                        <button
                          onClick={() => {
                            downloadText(shown, files[shown]);
                            record(statId, "download");
                          }}
                          className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-muted-foreground hover:text-primary"
                        >
                          <Download className="h-3 w-3" /> Download
                        </button>
                      </div>
                      <CodeBlock
                        code={files[shown]}
                        language={languageOf(shown)}
                        maxHeight="460px"
                      />
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <aside className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <Panel>
            <PriceTag
              item={{ price: 0n, currency: "QIE", model: "one-time" }}
              className="text-base"
            />
            <div className="mt-4 grid gap-2">
              {item.kind !== "skill" && (
                <ActionButton
                  primary
                  busy={busy === "clone"}
                  onClick={() => void clone()}
                  icon={AppWindow}
                >
                  Clone to my apps
                </ActionButton>
              )}
              <ActionButton
                primary={item.kind === "skill"}
                busy={busy === "zip"}
                onClick={() => void download()}
                icon={Download}
              >
                {item.kind === "skill" ? `Download the ${item.skillName} skill` : "Download .zip"}
              </ActionButton>
              <ShareButton />
            </div>
            <div className="mt-4 border-t border-border pt-3">
              <MetaRow label="Version" value={item.version} />
              <MetaRow label="Files" value={files ? paths.length : "…"} />
              <MetaRow label="Category" value={item.category} />
              {item.skillName && <MetaRow label="Skill name" value={item.skillName} />}
              <StatRows id={statId} />
            </div>
          </Panel>
        </aside>
      </div>
    </Shell>
  );
}

function LegacyListing({ id }: { id: number }) {
  const navigate = useNavigate();
  const { isConnected } = useAccount();
  const setPending = useEditorIntake((s) => s.setPending);
  const registry = useTemplateRegistry();
  const [busy, setBusy] = useState(false);
  const record = useRecordActivity();
  const { data: tpl, isLoading } = useQuery({
    queryKey: ["template-registry", "template", id, registry.registry],
    enabled: registry.configured,
    queryFn: () => registry.fetchTemplate(id),
  });

  if (isLoading)
    return (
      <Shell title="Template">
        <Loading label="Loading template" className="py-16" />
      </Shell>
    );
  if (!tpl || !tpl.active) {
    return (
      <Shell title="Listing">
        <EmptyState icon={Store} title="This listing is not available" action={<BackLink />} />
      </Shell>
    );
  }

  const openLegacy = async () => {
    if (!isConnected) return toast.error("Connect a wallet first.");
    setBusy(true);
    try {
      if (tpl.price > 0n) await registry.payForDeploy(id, tpl.price);
      setPending(`${tpl.name}.sol`, tpl.source);
      record(listingId("legacy", id), "clone");
      void navigate({ to: "/launchkit/editor" });
    } catch (e) {
      toast.error(txErrorMessage(e, "That failed."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title={tpl.name} subtitle={tpl.description}>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <CodeBlock code={tpl.source} language="solidity" maxHeight="620px" />
        </div>
        <aside className="lg:sticky lg:top-4 lg:self-start">
          <Panel>
            <KindBadge kind="template" />
            <div className="mt-3">
              <PriceTag
                item={{ price: tpl.price, currency: "QIE", model: "per-deploy" }}
                className="text-base"
              />
            </div>
            <div className="mt-4 grid gap-2">
              <button
                onClick={() => void openLegacy()}
                disabled={busy}
                className="inline-flex items-center justify-center gap-2 rounded bg-primary px-3 py-2 font-mono text-xs font-bold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Rocket className="h-3.5 w-3.5" />
                )}
                {tpl.price > 0n ? "Pay and open in Editor" : "Open in Editor"}
              </button>
              <ShareButton />
            </div>
            <div className="mt-4 border-t border-border pt-3">
              <MetaRow label="Creator" value={<BuilderName address={tpl.creator} />} />
              <MetaRow label="Deploys" value={tpl.deployCount} />
              <StatRows id={listingId("legacy", id)} />
            </div>
          </Panel>
        </aside>
      </div>
    </Shell>
  );
}

// --- DevStationMarketplace --------------------------------------------------

function MarketListingPage({ id, chainId }: { id: number; chainId: number }) {
  // Reads go to the listing's network through that network's public client.
  const market = useMarketplace(chainId);
  const {
    data: listing,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ["marketplace", "listing", market.chainId, id],
    enabled: market.configured,
    queryFn: () => market.fetchListing(id),
  });
  // A hidden listing is still shown to whoever bought it (or created it):
  // the files stay theirs. Same query as the view's own access check.
  const { data: owned, isLoading: checkingAccess } = useQuery({
    queryKey: ["marketplace", "access", market.chainId, id, market.address],
    enabled: !!listing?.hidden && !!market.address,
    queryFn: () => market.hasAccess(id),
  });

  if (!market.configured) {
    return (
      <Shell title="Listing">
        <EmptyState
          icon={Store}
          title={`${networkFullName(chainId)} has no marketplace yet`}
          action={<BackLink />}
        />
      </Shell>
    );
  }
  if (isLoading || (listing?.hidden && !!market.address && checkingAccess))
    return (
      <Shell title="Listing">
        <Loading label="Loading listing" className="py-16" />
      </Shell>
    );
  if (!listing || (listing.hidden && !owned)) {
    return (
      <Shell title="Listing">
        <EmptyState icon={Store} title="This listing is not available" action={<BackLink />} />
      </Shell>
    );
  }
  return <MarketListingView listing={listing} onChange={() => void refetch()} />;
}

function MarketListingView({
  listing,
  onChange,
}: {
  listing: MarketListing;
  onChange: () => void;
}) {
  // Every payment on this page (buy, pay per deploy, tip) goes to the
  // listing's own network: the hook switches the wallet there first when it
  // is elsewhere. Opening the files in the Editor or the App Builder does not
  // touch the network at all, so a template bought on Mainnet deploys to
  // whichever network the person picks at deploy time, Testnet included.
  const market = useMarketplace(listing.chainId);
  const navigate = useNavigate();
  const setPending = useEditorIntake((s) => s.setPending);
  const projects = useProjects();
  const [busy, setBusy] = useState<string | null>(null);
  const [files, setFiles] = useState<Bundle | null>(null);
  const [openFile, setOpenFile] = useState<string | null>(null);
  const [tipInput, setTipInput] = useState("");
  const record = useRecordActivity();
  const statId = listingId("market", listing.id, listing.chainId);
  const networkName = networkFullName(listing.chainId);
  // A testnet copy of a template sold on Mainnet: test QIE does not unlock
  // it (the file server refuses), so it is not offered here.
  const mainnetListing = useMainnetOnlyListings().get(statId) ?? null;
  /** "Buy for 5 QUSDC", or "Switch to QIE Mainnet to buy" while the wallet
   *  is on another network. The click does both: switch, then send. */
  const payLabel = (action: string, normal: string) =>
    market.needsSwitch ? switchLabel(listing.chainId, action) : normal;

  const isCreator =
    !!market.address && market.address.toLowerCase() === listing.creator.toLowerCase();
  const { data: bought, refetch: refetchAccess } = useQuery({
    queryKey: ["marketplace", "access", market.chainId, listing.id, market.address],
    enabled: !!market.address,
    queryFn: () => market.hasAccess(listing.id),
  });
  const mainnetOnly = !!mainnetListing && !isCreator;
  const unlocked = !mainnetOnly && (listing.price === 0n || isCreator || !!bought);
  // Files this browser kept because the upload after publishing failed.
  const { data: pending, refetch: refetchPending } = useQuery({
    queryKey: ["marketplace", "pending-upload", market.chainId, listing.contentHash],
    enabled: isCreator,
    queryFn: () => market.pendingFiles(listing),
  });
  const perDeploy = listing.model === "per-deploy";
  // Deactivated by its creator or hidden by moderation: not for sale, but
  // whoever bought it keeps it (the library lists it, the files download).
  const delisted = !listing.active || listing.hidden;
  const { creator: creatorShare } = splitSale(listing.price);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      const text = e instanceof Error ? e.message : "That failed.";
      toast.error(text.split("\n")[0].slice(0, 200));
    } finally {
      setBusy(null);
    }
  };

  const loadFiles = async () => {
    if (files) return files;
    const got = await market.downloadFiles(listing);
    setFiles(got);
    setOpenFile(Object.keys(got).sort()[0] ?? null);
    return got;
  };

  const solidityOf = (bundle: Bundle) => {
    const path = Object.keys(bundle).find((p) => p.endsWith(".sol"));
    if (!path) throw new Error("This template has no Solidity file.");
    return { path, source: bundle[path] };
  };

  const buy = () =>
    run("buy", async () => {
      await market.buy(listing);
      toast.success(`Purchased ${listing.name}`);
      await refetchAccess();
      void market.refetchPurchases();
      onChange();
      await loadFiles();
    });

  /** Compiles the template here, before any payment: a template that does
   *  not compile is not charged for. */
  const checkCompiles = async (bundle: Bundle) => {
    const { path, source } = solidityOf(bundle);
    const out = await compile({
      sources: { [path]: source },
      version: solcVersionForPragma(source) ?? DEFAULT_SOLC_VERSION,
      mainFile: path,
    });
    const problem = perDeployCompileProblem(out);
    if (problem) throw new Error(problem);
    return { path, source };
  };

  // Per deploy. A wallet that already has the files (it paid before) gets the
  // template compiled first and is charged only when it compiles, right
  // before it goes to the Editor to deploy. A first-time buyer's files unlock
  // only on payment, so they cannot be checked first: the button says so.
  const deployPerUse = () =>
    run("deploy", async () => {
      let ready: { path: string; source: string };
      if (bought) {
        ready = await checkCompiles(await loadFiles());
        await market.recordDeploy(listing);
      } else {
        await market.recordDeploy(listing);
        await refetchAccess();
        void market.refetchPurchases();
        ready = solidityOf(await loadFiles());
      }
      setPending(ready.path.split("/").pop() ?? ready.path, ready.source);
      onChange();
      void navigate({ to: "/launchkit/editor" });
    });

  const openTemplate = () =>
    run("open", async () => {
      const { path, source } = solidityOf(await loadFiles());
      setPending(path.split("/").pop() ?? path, source);
      record(statId, "clone");
      void navigate({ to: "/launchkit/editor" });
    });

  const cloneApp = () =>
    run("clone", async () => {
      const bundle = await loadFiles();
      projects.hydrate();
      const projectId = projects.create(listing.name, market.address ?? null);
      projects.update(projectId, { files: bundle });
      record(statId, "clone");
      toast.success("Cloned into your apps");
      void navigate({ to: "/launchkit/apps/$id", params: { id: projectId } });
    });

  const sendTip = () =>
    run("tip", async () => {
      const amount = parsePrice(tipInput, listing.currency);
      if (!amount) throw new Error(`Enter a tip in ${listing.currency}.`);
      await market.tip(listing, amount);
      toast.success(
        `Sent ${formatAmount(amount, listing.currency)} ${listing.currency} to the creator`,
      );
      setTipInput("");
    });

  const sortedPaths = useMemo(() => (files ? Object.keys(files).sort() : []), [files]);
  const previewPaths = listing.metadata.files ?? [];

  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "Marketplace", listing.name]}
        title={listing.name}
        subtitle={listing.description}
      />
      {delisted && (
        <p
          role="status"
          className="mx-5 mt-4 rounded-md border border-border bg-surface-2 px-3 py-2 text-xs text-muted-foreground sm:mx-8 lg:mx-12"
        >
          No longer listed: this is not for sale any more.
          {unlocked ? " You have it, so its files are still yours to open and download." : ""}
        </p>
      )}
      {market.needsSwitch && listing.price > 0n && !delisted && (
        <p
          role="status"
          className="mx-5 mt-4 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning sm:mx-8 lg:mx-12"
        >
          This listing is sold on {networkName}. Your wallet is on another network: paying asks it
          to switch to {networkName} first, and nothing is sent until it has.
        </p>
      )}
      <div className="grid gap-6 px-5 py-6 sm:px-8 lg:grid-cols-3 lg:px-12">
        <div className="space-y-4 lg:col-span-2">
          <Panel>
            <div className="flex flex-wrap items-center gap-2">
              <KindBadge kind={listing.kind} />
              <NetworkBadge chainId={listing.chainId} />
              {listing.metadata.category && (
                <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10.5px] uppercase text-muted-foreground">
                  {listing.metadata.category}
                </span>
              )}
              {listing.featuredUntil > Date.now() && (
                <span className="rounded bg-primary px-1.5 py-0.5 font-mono text-[10.5px] font-bold uppercase text-primary-foreground">
                  Featured
                </span>
              )}
            </div>
            {listing.metadata.readme ? (
              <div className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                {listing.metadata.readme}
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">{listing.description}</p>
            )}
            {(listing.metadata.tags?.length ?? 0) > 0 && (
              <div className="mt-3 flex flex-wrap gap-1">
                {listing.metadata.tags!.map((tag) => (
                  <span
                    key={tag}
                    className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
            {listing.metadata.demoUrl && (
              <a
                href={listing.metadata.demoUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="mt-4 inline-flex items-center gap-1.5 font-mono text-xs text-primary hover:underline"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Live demo
              </a>
            )}
          </Panel>

          {listing.kind === "skill" && (
            <GettingStarted
              kind="skill"
              steps={[]}
              skillName={skillNameFromPaths(listing.metadata.files ?? [])}
            />
          )}

          {/* Files */}
          <div className="rounded-lg border border-border bg-surface">
            <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
              <span className="font-mono text-xs font-bold uppercase tracking-wider text-foreground">
                What you get
              </span>
              {files && (
                <button
                  onClick={() => {
                    record(statId, "download");
                    void downloadZip(
                      files,
                      `${skillNameFromPaths(Object.keys(files)) ?? (listing.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "listing")}.zip`,
                    );
                  }}
                  className="inline-flex items-center gap-1.5 font-mono text-[11px] text-primary hover:underline"
                >
                  <Download className="h-3 w-3" /> Download all
                </button>
              )}
              {unlocked && !files && (
                <button
                  onClick={() => void run("files", loadFiles)}
                  disabled={busy === "files"}
                  className="inline-flex items-center gap-1.5 font-mono text-[11px] text-primary hover:underline disabled:opacity-50"
                >
                  {busy === "files" ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <FileText className="h-3 w-3" />
                  )}
                  Show the files
                </button>
              )}
            </div>
            {files ? (
              <div className="grid md:grid-cols-[220px_1fr]">
                <ul className="max-h-[520px] overflow-auto border-b border-border p-2 md:border-b-0 md:border-r">
                  {sortedPaths.map((path) => (
                    <li key={path}>
                      <button
                        onClick={() => setOpenFile(path)}
                        className={`w-full truncate rounded px-2 py-1 text-left font-mono text-[11px] ${openFile === path ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                      >
                        {path}
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="min-w-0 p-3">
                  {openFile && (
                    <>
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[11px] text-foreground">
                          {openFile}
                        </span>
                        <button
                          onClick={() => {
                            downloadText(openFile, files[openFile]);
                            record(statId, "download");
                          }}
                          className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-muted-foreground hover:text-primary"
                        >
                          <Download className="h-3 w-3" /> Download
                        </button>
                      </div>
                      <CodeBlock
                        code={files[openFile]}
                        language={languageOf(openFile)}
                        maxHeight="460px"
                      />
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-4">
                {previewPaths.length > 0 ? (
                  <ul className="grid gap-1 sm:grid-cols-2">
                    {previewPaths.map((path) => (
                      <li
                        key={path}
                        className="flex items-center gap-1.5 truncate font-mono text-[11px] text-muted-foreground"
                      >
                        {unlocked ? (
                          <FileText className="h-3 w-3 shrink-0" />
                        ) : (
                          <Lock className="h-3 w-3 shrink-0 text-meta" />
                        )}
                        {path}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="font-mono text-[11px] text-meta">
                    {unlocked ? "Open to see the files" : "Unlocks on purchase"}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Purchase panel */}
        <aside className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <Panel>
            <PriceTag item={listing} className="text-lg" />
            {listing.price > 0n && (
              <p className="mt-2 text-xs text-muted-foreground">
                {perDeploy ? PER_DEPLOY_NOTE : "Pay once, keep forever"}
              </p>
            )}

            <div className="mt-4 grid gap-2">
              {isCreator && pending && (
                <div className="rounded border border-warning/50 bg-warning/10 p-2.5">
                  <p className="font-mono text-[11px] leading-relaxed text-foreground">
                    Files not uploaded yet: buyers can't download them.
                  </p>
                  <div className="mt-2">
                    <ActionButton
                      primary
                      busy={busy === "finish-upload"}
                      onClick={() =>
                        run("finish-upload", async () => {
                          await market.finishUpload(listing);
                          await refetchPending();
                          toast.success("Files uploaded. Your listing is complete.");
                        })
                      }
                      icon={Upload}
                    >
                      Finish upload
                    </ActionButton>
                  </div>
                </div>
              )}
              {isCreator && (
                <Link
                  to="/launchkit/marketplace/creator"
                  className="inline-flex items-center justify-center gap-2 rounded border border-primary/50 bg-primary/10 px-3 py-2 font-mono text-xs text-primary"
                >
                  Manage listing
                </Link>
              )}

              {mainnetOnly && mainnetListing ? (
                <div className="rounded border border-warning/50 bg-warning/10 p-2.5">
                  <p className="font-mono text-[11px] font-bold uppercase text-warning">
                    Mainnet only
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-foreground">
                    This template is sold on QIE Mainnet. Buying this testnet copy with test QIE
                    does not unlock its files.
                  </p>
                  <Link
                    to="/launchkit/marketplace/$listingId"
                    params={{ listingId: mainnetListing }}
                    className="mt-2 inline-flex items-center gap-1.5 font-mono text-xs text-primary hover:underline"
                  >
                    Open the Mainnet listing
                  </Link>
                </div>
              ) : !market.address ? (
                <p className="rounded border border-border bg-surface-2 p-2 text-center font-mono text-[11px] text-muted-foreground">
                  Connect a wallet to {listing.price === 0n ? "open" : "buy"}
                </p>
              ) : delisted && !unlocked ? (
                <p className="rounded border border-border bg-surface-2 p-2 text-center font-mono text-[11px] text-muted-foreground">
                  No longer for sale
                </p>
              ) : perDeploy && !isCreator && !delisted ? (
                <ActionButton primary busy={busy === "deploy"} onClick={deployPerUse} icon={Rocket}>
                  {payLabel(
                    "pay and deploy",
                    bought
                      ? `Check, pay ${formatPrice(listing.price, listing.currency)} and deploy`
                      : `Pay ${formatPrice(listing.price, listing.currency)} to unlock and deploy`,
                  )}
                </ActionButton>
              ) : !unlocked ? (
                <ActionButton primary busy={busy === "buy"} onClick={buy} icon={ShoppingBag}>
                  {payLabel("buy", `Buy for ${formatPrice(listing.price, listing.currency)}`)}
                </ActionButton>
              ) : listing.kind === "template" ? (
                <ActionButton primary busy={busy === "open"} onClick={openTemplate} icon={Code2}>
                  Open in Editor
                </ActionButton>
              ) : listing.kind === "app" || listing.kind === "ui-kit" ? (
                <ActionButton primary busy={busy === "clone"} onClick={cloneApp} icon={AppWindow}>
                  Clone to my apps
                </ActionButton>
              ) : (
                <ActionButton
                  primary
                  busy={busy === "files"}
                  onClick={() => void run("files", loadFiles)}
                  icon={FileText}
                >
                  {listing.kind === "skill" ? "Open the skill" : "Open the kit"}
                </ActionButton>
              )}

              {/* hasAccess is true for everyone on a free listing; Library lists
                  only purchases, so the badge is for paid ones. */}
              {bought && !isCreator && listing.price > 0n && (
                <p className="flex items-center justify-center gap-1 font-mono text-[11px] text-success">
                  <Check className="h-3 w-3" /> In your library
                </p>
              )}
              {listing.kind === "template" && (
                <p className="text-center font-mono text-[10.5px] leading-relaxed text-meta">
                  {listing.price > 0n ? `Paid on ${networkName}. ` : ""}Deploy it to Mainnet or
                  Testnet: you pick the network at deploy.
                </p>
              )}
              <ShareButton />
            </div>

            <div className="mt-4 border-t border-border pt-3">
              <MetaRow label="Creator" value={<BuilderName address={listing.creator} />} />
              <MetaRow label="Sold on" value={networkName} />
              {listing.price > 0n && listing.sales > 0 && (
                <MetaRow label="Sold" value={listing.sales} />
              )}
              {perDeploy && <MetaRow label="Deploys" value={listing.deploys} />}
              <StatRows id={statId} tippable chainId={listing.chainId} />
              {listing.price > 0n && (
                <MetaRow
                  label="Creator receives"
                  value={formatPrice(creatorShare, listing.currency)}
                />
              )}
              {listing.metadata.version && (
                <MetaRow label="Version" value={listing.metadata.version} />
              )}
              <MetaRow label="Listed" value={new Date(listing.createdAt).toLocaleDateString()} />
            </div>
          </Panel>

          {!isCreator && market.address && (
            <Panel>
              <div className="flex items-center gap-2 font-mono text-xs font-bold text-foreground">
                <Gift className="h-3.5 w-3.5 text-primary" /> Tip the creator
              </div>
              <div className={market.needsSwitch ? "mt-3 grid gap-2" : "mt-3 flex gap-2"}>
                <input
                  value={tipInput}
                  onChange={(e) => setTipInput(e.target.value)}
                  inputMode="decimal"
                  placeholder={`Amount (${listing.currency})`}
                  className="min-w-0 flex-1 rounded border border-border bg-background px-2.5 py-2 font-mono text-xs text-foreground placeholder:text-meta focus:border-primary focus:outline-none"
                />
                <button
                  onClick={sendTip}
                  disabled={busy === "tip"}
                  className="inline-flex items-center justify-center gap-1.5 rounded border border-border px-3 py-2 font-mono text-xs text-foreground hover:border-primary hover:text-primary disabled:opacity-50"
                >
                  {busy === "tip" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Copy className="hidden h-3.5 w-3.5" />
                  )}
                  {payLabel("tip", "Tip")}
                </button>
              </div>
            </Panel>
          )}
        </aside>
      </div>
    </div>
  );
}

function ActionButton({
  children,
  onClick,
  busy,
  primary,
  icon: Icon,
}: {
  children: React.ReactNode;
  onClick: () => void;
  busy?: boolean;
  primary?: boolean;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <button
      onClick={onClick}
      disabled={busy}
      className={
        primary
          ? "inline-flex items-center justify-center gap-2 rounded bg-primary px-3 py-2.5 font-mono text-xs font-bold text-primary-foreground transition hover:bg-primary-hover disabled:opacity-50"
          : "inline-flex items-center justify-center gap-2 rounded border border-border px-3 py-2 font-mono text-xs text-foreground hover:border-primary hover:text-primary disabled:opacity-50"
      }
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}
      {children}
    </button>
  );
}
