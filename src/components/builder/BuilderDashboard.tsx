import { useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  AppWindow,
  ArrowUpRight,
  Award,
  BadgeCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Coins,
  Copy,
  ExternalLink,
  Flame,
  Gift,
  Lock,
  RefreshCw,
  Rocket,
  Search,
  Share2,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Tags,
  Trophy,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useBuilderOverview } from "@/hooks/useBuilderOverview";
import { useQieIdentity } from "@/hooks/useQieIdentity";
import { useProjects as useApps, fileCount } from "@/lib/appgen/projects";
import { devstationExplorerBase, slugForChainId } from "@/lib/explorer/network";
import { shortAddr, timeAgo, withCommas } from "@/lib/explorer/format";
import { QIE_ID_REGISTER_URL, formatWalletAge } from "@/lib/qie/identity";
import { canPresent } from "@/lib/qie/client";
import { achievementsFor, type Achievement } from "@/lib/builder/achievements";
import { dayStart, mergeTimeline, type ActivityEvent } from "@/lib/builder/activity";
import {
  formatAmount,
  formatPrice,
  kindFromCode,
  kindInfo,
  listingId,
} from "@/lib/marketplace/listing";
import { TIER_LABEL } from "@/lib/reputation";
import { docsHref } from "@/lib/site-hosts";
import { ActivityHeatmap } from "./ActivityHeatmap";
import { BuilderName, Identicon, WalletText } from "./BuilderName";
import { AccountPanel } from "./AccountPanel";
import { summarize, type Deployment, type Listing, type Model } from "./dashboard-model";
import { APPS_DOMAIN } from "@/lib/site-hosts";

// A builder's dashboard and public profile, in one component.
//
// `owner` is true when the connected wallet is the one being viewed: the owner
// also sees work that lives only in their browser (apps they built), their
// linked accounts, and the actions that are theirs to take. Everything else is
// the same for every viewer, because it is read from chain.
//
// Laid out as a header, four headline numbers and tabs, rather than every
// section at once: a profile with fifty events and twenty contracts used to be
// a five-screen scroll. Lists are searchable, filterable and paged; a source
// that could not be read is left out rather than shown as an error box; and
// zero is never dressed up as an achievement.

type Tab = "overview" | "contracts" | "marketplace" | "activity" | "achievements";
const TABS: Tab[] = ["overview", "contracts", "marketplace", "activity", "achievements"];

const ICON: Record<ActivityEvent["kind"], React.ComponentType<{ className?: string }>> = {
  deploy: Rocket,
  listing: Store,
  sale: Coins,
  "deploy-sale": Coins,
  tip: Gift,
  purchase: ShoppingBag,
  label: Tags,
  app: AppWindow,
  tx: Wallet,
};

const ACHIEVEMENT_ICON: Record<
  Achievement["group"],
  React.ComponentType<{ className?: string }>
> = {
  ship: Rocket,
  quality: ShieldCheck,
  market: Store,
  community: Sparkles,
  identity: BadgeCheck,
};

export function BuilderDashboard({ address, owner }: { address: string; owner: boolean }) {
  const overview = useBuilderOverview(address);
  const identity = useQieIdentity(address);
  const apps = useApps((s) => s.projects);
  const hydrateApps = useApps((s) => s.hydrate);
  useEffect(() => {
    if (owner) hydrateApps();
  }, [owner, hydrateApps]);
  const myApps = useMemo(
    () =>
      owner ? apps.filter((a) => !a.owner || a.owner.toLowerCase() === address.toLowerCase()) : [],
    [owner, apps, address],
  );

  const [tab, setTab] = useState<Tab>("overview");
  // Deep links (#contracts) are read after mount, so the server render and
  // the first client render agree.
  useEffect(() => {
    const hash = window.location.hash.slice(1) as Tab;
    if (TABS.includes(hash)) setTab(hash);
  }, []);
  const [day, setDay] = useState<number | null>(null);
  const go = (t: Tab) => {
    setTab(t);
    const url = `${window.location.pathname}${window.location.search}${t === "overview" ? "" : `#${t}`}`;
    window.history.replaceState(window.history.state, "", url);
  };

  const data = overview.data;
  const model = useMemo(() => (data ? summarize(data) : null), [data]);

  const names = identity.data?.names ?? [];
  const primary = names.find(canPresent) ?? null;
  const chosenNames = names.filter((n) => !n.free && !n.received).length;
  const noChosenName =
    (identity.data?.nameCount ?? 0) === 0 ||
    (names.length === identity.data?.nameCount &&
      chosenNames === 0 &&
      names.every((n) => !n.unverified));
  const walletAgeDays =
    identity.data?.walletAgeMs != null ? Math.floor(identity.data.walletAgeMs / 86_400_000) : null;

  const stamps = useMemo(() => {
    if (!model) return [];
    const s = [...model.walletActivity, ...model.incomingMarketTimes];
    if (model.walletActivity.length === 0) {
      s.push(...model.deployments.map((d) => d.deployedAt), ...model.labels.map((l) => l.at));
    }
    if (owner) s.push(...myApps.map((a) => a.updatedAt));
    return s;
  }, [model, owner, myApps]);

  const timeline = useMemo(() => {
    if (!model || !data) return [];
    const events: ActivityEvent[] = [...model.events];
    for (const site of data.sites ?? []) {
      events.push({
        kind: "app",
        at: site.updatedAt,
        title: `Published ${site.slug}.${APPS_DOMAIN}`,
        href: site.url,
        external: true,
        key: `site:${site.slug}`,
      });
    }
    for (const app of myApps) {
      events.push({
        kind: "app",
        at: app.createdAt,
        title: `Started building ${app.name}`,
        detail: `${fileCount(app)} files`,
        href: `/launchkit/apps/${app.id}`,
        key: `app:${app.id}`,
      });
    }
    return mergeTimeline(events, 500);
  }, [model, data, myApps]);

  const achievements = useMemo(() => {
    if (!model) return [];
    // Longest streak, from the same days the heatmap draws.
    const days = [...new Set(stamps.map(dayStart))].sort((a, b) => a - b);
    let longest = 0;
    let run = 0;
    for (let i = 0; i < days.length; i++) {
      run = i > 0 && days[i] - days[i - 1] === 86_400_000 ? run + 1 : 1;
      longest = Math.max(longest, run);
    }
    return achievementsFor({
      deployments: model.contracts,
      verified: model.verified,
      networks: model.networksActive.length,
      templatesUsed: model.templatesUsed,
      templateDeploys: model.templateDeploys,
      listings: model.listings.length,
      sales: model.sales,
      paidDeploys: model.paidDeploys,
      tipsReceived: model.tipsReceived,
      appsBuilt: myApps.length,
      appsPublished: data?.sites?.length ?? 0,
      labels: model.labels.length,
      qieNames: chosenNames,
      walletAgeDays,
      longestStreak: longest,
      leaderboardRank: model.standing.rank?.rank ?? null,
    });
  }, [model, stamps, myApps, data, chosenNames, walletAgeDays]);

  const explorerBase = devstationExplorerBase(slugForChainId(1990));

  return (
    <div className="space-y-4 px-5 py-5 sm:px-8 lg:px-12">
      {/* ── Header ─────────────────────────────────────────────── */}
      <section className="rounded-xl border border-border bg-surface">
        <div className="flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Identicon address={address} size={40} />
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <h2 className="truncate font-mono text-base font-bold text-foreground">
                  {identity.isLoading ? (
                    <Skeleton className="h-6 w-40" />
                  ) : primary ? (
                    primary.full
                  ) : (
                    shortAddr(address)
                  )}
                </h2>
                {primary && !primary.free && (
                  <BadgeCheck className="h-4 w-4 shrink-0 text-info" aria-label="QIE ID" />
                )}
                {primary?.free && (
                  <span
                    className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-meta"
                    title="A free name QIE gives every new wallet"
                  >
                    free name
                  </span>
                )}
                {owner && (
                  <span className="rounded bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] text-primary">
                    You
                  </span>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10.5px] text-muted-foreground">
                <CopyAddress address={address} />
                <a
                  href={`${explorerBase}/address/${address}`}
                  className="inline-flex items-center gap-1 hover:text-primary"
                >
                  Explorer <ExternalLink className="h-3 w-3" />
                </a>
                <ShareProfile address={address} />
                {walletAgeDays !== null && (
                  <span className="text-meta">
                    Wallet age {formatWalletAge(identity.data?.walletAgeMs ?? null)}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-stretch gap-2">
            {model ? (
              <StandingChip model={model} />
            ) : (
              <Skeleton className="h-[44px] w-40 rounded-lg" />
            )}
            {model?.balances.map((b) => (
              <div
                key={b.chain}
                className="rounded-lg border border-border bg-background/50 px-2.5 py-1.5"
              >
                <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-meta">
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      b.testnet ? "bg-warning" : "bg-success",
                    )}
                  />
                  {b.chain}
                </div>
                <div className="font-mono text-xs font-semibold text-foreground">
                  {b.native !== null ? formatAmount(BigInt(b.native), "QIE") : "-"}{" "}
                  <span className="text-[10px] font-normal text-meta">QIE</span>
                </div>
                {b.qusdc && BigInt(b.qusdc) > 0n && (
                  <div className="font-mono text-[10px] text-muted-foreground">
                    {formatAmount(BigInt(b.qusdc), "QUSDC")} QUSDC
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {owner && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-4 py-2">
            <QuickAction to="/launchkit/deploy" icon={Rocket} primary>
              Deploy a contract
            </QuickAction>
            <QuickAction to="/launchkit/editor" icon={Sparkles}>
              Open the editor
            </QuickAction>
            <QuickAction to="/launchkit/marketplace/sell" icon={Store}>
              Sell on the marketplace
            </QuickAction>
            {noChosenName && !identity.isLoading && (
              <a
                href={QIE_ID_REGISTER_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-info/40 bg-info/10 px-2.5 py-1 font-mono text-[10px] text-info hover:bg-info/20"
              >
                <BadgeCheck className="h-3 w-3" />
                {primary?.free ? "Choose your own .qie name" : "Get a .qie name"}
              </a>
            )}
          </div>
        )}
      </section>

      {overview.isError && !model ? (
        <div className="rounded-xl border border-border bg-surface p-10 text-center">
          <p className="font-mono text-sm text-foreground">Network not answering</p>
          <button
            onClick={() => void overview.refetch()}
            className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 font-mono text-xs hover:border-primary hover:text-primary"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Try again
          </button>
        </div>
      ) : (
        <>
          {/* ── Headline numbers: only the ones with something in them ── */}
          {model && !hasActivity(model) ? (
            <section className="rounded-xl border border-dashed border-border p-6 text-center">
              <p className="font-mono text-sm text-foreground">Nothing built yet</p>
              <p className="mt-0.5 font-mono text-[10.5px] text-meta">
                Deploy a contract and it shows up here.
              </p>
            </section>
          ) : (
            <section className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {(!model || model.contracts > 0) && (
                <Kpi
                  icon={Rocket}
                  label="Contracts"
                  value={model ? withCommas(model.contracts) : null}
                  sub={
                    model && model.checked > 0
                      ? `${Math.round((model.verified / model.checked) * 100)}% source-verified`
                      : model
                        ? "Deployed through DevStation"
                        : null
                  }
                  onClick={() => go("contracts")}
                />
              )}
              {(!model || model.listings.length > 0) && (
                <Kpi
                  icon={Store}
                  label="Marketplace"
                  value={model ? earningsHeadline(model) : null}
                  sub={model ? marketplaceSub(model) : null}
                  onClick={() => go("marketplace")}
                />
              )}
              {(!model || model.labels.length > 0) && (
                <Kpi
                  icon={Tags}
                  label="Contracts named"
                  value={model ? withCommas(model.labels.length) : null}
                  sub={model ? "In the onchain Label Registry" : null}
                  onClick={() => go("activity")}
                />
              )}
              {(!model || (model.txCount ?? 0) > 0) && (
                <Kpi
                  icon={Wallet}
                  label="Transactions"
                  value={model ? withCommas(model.txCount ?? 0) : null}
                  sub={model ? "On QIE Mainnet" : null}
                  href={`${explorerBase}/address/${address}`}
                />
              )}
            </section>
          )}

          {/* ── Tabs ──────────────────────────────────────────────── */}
          <div className="sticky top-0 z-10 -mx-5 border-b border-border bg-background/95 px-5 backdrop-blur sm:-mx-8 sm:px-8 lg:-mx-12 lg:px-12">
            <nav className="flex gap-1 overflow-x-auto" role="tablist">
              {TABS.map((t) => (
                <button
                  key={t}
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => go(t)}
                  className={cn(
                    "relative shrink-0 px-3 py-3 font-mono text-xs capitalize transition",
                    tab === t ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t}
                  {t === "contracts" && model ? <Count n={model.contracts} /> : null}
                  {t === "marketplace" && model ? <Count n={model.listings.length} /> : null}
                  {t === "achievements" && model ? (
                    <Count
                      n={achievements.filter((a) => a.earned).length}
                      of={achievements.length}
                    />
                  ) : null}
                  {tab === t && (
                    <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" />
                  )}
                </button>
              ))}
            </nav>
          </div>

          {!model ? (
            <LoadingTab />
          ) : tab === "overview" ? (
            <OverviewTab
              model={model}
              stamps={stamps}
              timeline={timeline}
              achievements={achievements}
              owner={owner}
              onDay={(d) => {
                setDay(d);
                if (d !== null) go("activity");
              }}
              go={go}
            />
          ) : tab === "contracts" ? (
            <ContractsTab model={model} />
          ) : tab === "marketplace" ? (
            <MarketplaceTab model={model} owner={owner} />
          ) : tab === "activity" ? (
            <ActivityTab timeline={timeline} stamps={stamps} day={day} setDay={setDay} />
          ) : (
            <AchievementsTab achievements={achievements} />
          )}

          <div className="flex items-center justify-between font-mono text-[10px] text-meta">
            <span>
              Read from QIE Mainnet, QIE Testnet and their explorers
              {overview.dataUpdatedAt
                ? ` · ${timeAgo(new Date(overview.dataUpdatedAt).toISOString())}`
                : ""}
            </span>
            <button
              onClick={() => void overview.refetch()}
              disabled={overview.isFetching}
              className="inline-flex items-center gap-1 hover:text-primary disabled:opacity-50"
            >
              <RefreshCw className={cn("h-3 w-3", overview.isFetching && "animate-spin")} />
              Refresh
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ───────────────────────────────────────────────────────────── tabs

function OverviewTab({
  model,
  stamps,
  timeline,
  achievements,
  owner,
  onDay,
  go,
}: {
  model: Model;
  stamps: number[];
  timeline: ActivityEvent[];
  achievements: Achievement[];
  owner: boolean;
  onDay: (day: number | null) => void;
  go: (t: Tab) => void;
}) {
  // Closest to unlocking first: what to do next, not a wall of padlocks.
  const next = achievements
    .filter((a) => !a.earned)
    .sort((a, b) => b.current / b.target - a.current / a.target)
    .slice(0, 3);
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 space-y-5">
        {stamps.length > 0 && (
          <Card title="Activity" icon={Flame} note="Click a day to see what happened">
            <ActivityHeatmap timestamps={stamps} onSelect={onDay} />
          </Card>
        )}
        <Card
          title="Recent activity"
          icon={Sparkles}
          action={
            timeline.length > 6 ? (
              <button
                onClick={() => go("activity")}
                className="font-mono text-[10.5px] text-primary hover:underline"
              >
                View all {timeline.length} →
              </button>
            ) : null
          }
        >
          {timeline.length === 0 ? (
            <Empty>Nothing yet</Empty>
          ) : (
            <ol className="divide-y divide-border/60">
              {timeline.slice(0, 6).map((e) => (
                <EventRow key={e.key ?? `${e.kind}:${e.at}`} event={e} />
              ))}
            </ol>
          )}
        </Card>
      </div>

      <div className="min-w-0 space-y-5">
        <Card title="Standing" icon={Trophy}>
          <StandingDetail model={model} />
        </Card>
        <Card
          title="Next achievements"
          icon={Award}
          action={
            <button
              onClick={() => go("achievements")}
              className="font-mono text-[10.5px] text-primary hover:underline"
            >
              All →
            </button>
          }
        >
          {next.length === 0 ? (
            <Empty>Every achievement unlocked.</Empty>
          ) : (
            <div className="space-y-3">
              {next.map((a) => (
                <AchievementRow key={a.id} a={a} />
              ))}
            </div>
          )}
        </Card>
        <Card title="By network" icon={Rocket}>
          <div className="divide-y divide-border/60">
            {model.balances.map((b) => {
              const contracts = model.deployments.filter((d) => d.chain === b.chain).length;
              const listings = model.listings.filter((l) => l.chain === b.chain).length;
              return (
                <div
                  key={b.chain}
                  className="flex items-center justify-between py-2 font-mono text-[10.5px]"
                >
                  <span className="flex items-center gap-1.5 text-foreground">
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        b.testnet ? "bg-warning" : "bg-success",
                      )}
                    />
                    {b.chain}
                  </span>
                  <span className="text-muted-foreground">
                    {contracts} contracts · {listings} listings
                  </span>
                </div>
              );
            })}
          </div>
        </Card>
        {owner && <AccountPanel />}
      </div>
    </div>
  );
}

const PAGE = 10;

function ContractsTab({ model }: { model: Model }) {
  const [q, setQ] = useState("");
  const [net, setNet] = useState<"all" | "mainnet" | "testnet">("all");
  const [ver, setVer] = useState<"all" | "verified" | "unverified">("all");
  const [sort, setSort] = useState<"newest" | "oldest" | "name">("newest");
  const [page, setPage] = useState(0);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = model.deployments.filter(
      (d) =>
        (net === "all" || (net === "testnet") === d.testnet) &&
        (ver === "all" || (ver === "verified" ? d.verified === true : d.verified !== true)) &&
        (!needle ||
          d.projectName.toLowerCase().includes(needle) ||
          (d.templateId || "custom").toLowerCase().includes(needle) ||
          d.contractAddress.toLowerCase().includes(needle)),
    );
    return [...list].sort((a, b) =>
      sort === "name"
        ? (a.projectName || "").localeCompare(b.projectName || "")
        : sort === "oldest"
          ? a.deployedAt - b.deployedAt
          : b.deployedAt - a.deployedAt,
    );
  }, [model, q, net, ver, sort]);

  useEffect(() => setPage(0), [q, net, ver, sort]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown = rows.slice(page * PAGE, page * PAGE + PAGE);

  if (model.deployments.length === 0) {
    return (
      <Card title="Contracts" icon={Rocket}>
        <Empty>
          No contracts yet.{" "}
          <Link to="/launchkit/deploy" className="text-primary hover:underline">
            Deploy one →
          </Link>
        </Empty>
      </Card>
    );
  }

  return (
    <Card title="Contracts" icon={Rocket} note={`${rows.length} of ${model.deployments.length}`}>
      <Toolbar>
        <SearchBox value={q} onChange={setQ} placeholder="Search name, template or address" />
        <Segmented
          value={net}
          onChange={setNet}
          options={[
            ["all", "All networks"],
            ["mainnet", "Mainnet"],
            ["testnet", "Testnet"],
          ]}
        />
        <Segmented
          value={ver}
          onChange={setVer}
          options={[
            ["all", "Any"],
            ["verified", "Verified"],
            ["unverified", "Unverified"],
          ]}
        />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as typeof sort)}
          className="rounded-md border border-border bg-background px-2 py-1.5 font-mono text-[10.5px] text-foreground"
          aria-label="Sort"
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="name">Name A-Z</option>
        </select>
      </Toolbar>

      {rows.length === 0 ? (
        <Empty>No contracts match these filters.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] whitespace-nowrap text-left font-mono text-[10.5px]">
            <thead className="text-meta">
              <tr className="border-b border-border">
                <th className="py-2 pr-8 font-normal">Contract</th>
                <th className="py-2 pr-8 font-normal">Network</th>
                <th className="py-2 pr-8 font-normal">Address</th>
                <th className="py-2 pr-8 font-normal">Source</th>
                <th className="py-2 pr-8 font-normal">Deployed</th>
                <th className="w-full" aria-hidden />
              </tr>
            </thead>
            <tbody>
              {shown.map((d) => (
                <ContractRow key={`${d.chainId}:${d.txHash}`} d={d} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={page} pages={pages} setPage={setPage} />
    </Card>
  );
}

function ContractRow({ d }: { d: Deployment }) {
  const base = devstationExplorerBase(slugForChainId(d.chainId));
  return (
    <tr className="border-b border-border/60 last:border-0 hover:bg-surface-2/50">
      <td className="py-2 pr-8">
        <div className="text-foreground">{d.projectName || "Untitled"}</div>
        <div className="text-[10px] text-meta">{d.templateId || "custom"}</div>
      </td>
      <td className="py-2 pr-8">
        <NetworkPill testnet={d.testnet} name={d.chain} />
      </td>
      <td className="py-2 pr-8">
        <a href={`${base}/address/${d.contractAddress}`} className="text-info hover:underline">
          {shortAddr(d.contractAddress)}
        </a>
      </td>
      <td className="py-2 pr-8">
        {d.verified === true ? (
          <span className="inline-flex items-center gap-1 text-success">
            <ShieldCheck className="h-3 w-3" /> Verified
          </span>
        ) : d.verified === false ? (
          <a href={`${base}/address/${d.contractAddress}`} className="text-warning hover:underline">
            Not verified
          </a>
        ) : (
          <span className="text-meta">Unknown</span>
        )}
      </td>
      <td className="py-2 pr-8 text-muted-foreground">
        {timeAgo(new Date(d.deployedAt).toISOString())}
      </td>
      <td aria-hidden />
    </tr>
  );
}

function MarketplaceTab({ model, owner }: { model: Model; owner: boolean }) {
  const [status, setStatus] = useState<"all" | "live" | "unlisted">("all");
  const [net, setNet] = useState<"all" | "mainnet" | "testnet">("all");
  const rows = model.listings.filter(
    (l) =>
      (net === "all" || (net === "testnet") === l.testnet) &&
      (status === "all" || (status === "live") === (l.active && !l.hidden)),
  );
  const pending = model.pendingMainnet.QIE > 0n || model.pendingMainnet.QUSDC > 0n;

  return (
    <div className="space-y-5">
      <section className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat label="Earned on mainnet" value={earnedText(model)} />
        <Stat
          label="Ready to withdraw"
          value={pending ? amountsText(model.pendingMainnet) : "Nothing yet"}
          action={
            owner && pending ? (
              <Link to="/launchkit/marketplace/creator" className="text-primary hover:underline">
                Withdraw →
              </Link>
            ) : null
          }
        />
        <Stat
          label="Sales and paid deploys"
          value={
            model.sales + model.paidDeploys > 0
              ? withCommas(model.sales + model.paidDeploys)
              : "None yet"
          }
        />
        <Stat label="Live listings" value={withCommas(model.activeListings)} />
      </section>

      <Card
        title="Listings"
        icon={Store}
        action={
          owner ? (
            <Link
              to="/launchkit/marketplace/sell"
              className="font-mono text-[10.5px] text-primary hover:underline"
            >
              New listing →
            </Link>
          ) : null
        }
      >
        {model.listings.length === 0 ? (
          <Empty>
            Nothing listed yet.{" "}
            {owner && (
              <Link to="/launchkit/marketplace/sell" className="text-primary hover:underline">
                Sell →
              </Link>
            )}
          </Empty>
        ) : (
          <>
            <Toolbar>
              <Segmented
                value={status}
                onChange={setStatus}
                options={[
                  ["all", "All"],
                  ["live", "Live"],
                  ["unlisted", "Unlisted"],
                ]}
              />
              <Segmented
                value={net}
                onChange={setNet}
                options={[
                  ["all", "All networks"],
                  ["mainnet", "Mainnet"],
                  ["testnet", "Testnet"],
                ]}
              />
            </Toolbar>
            {rows.length === 0 ? (
              <Empty>No listings match these filters.</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] whitespace-nowrap text-left font-mono text-[10.5px]">
                  <thead className="text-meta">
                    <tr className="border-b border-border">
                      <th className="py-2 pr-8 font-normal">Listing</th>
                      <th className="py-2 pr-8 font-normal">Price</th>
                      <th className="py-2 pr-8 text-right font-normal">Sales</th>
                      <th className="py-2 pr-8 font-normal">Network</th>
                      <th className="py-2 pr-8 font-normal">Status</th>
                      <th className="w-full" aria-hidden />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((l) => (
                      <ListingRow key={`${l.chainId}:${l.id}`} l={l} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}

function ListingRow({ l }: { l: Listing }) {
  const live = l.active && !l.hidden;
  return (
    <tr className="border-b border-border/60 last:border-0 hover:bg-surface-2/50">
      <td className="py-2 pr-8">
        <Link
          to="/launchkit/marketplace/$listingId"
          params={{ listingId: listingId("market", l.id, l.chainId) }}
          className="text-foreground hover:text-primary"
        >
          {l.name}
        </Link>
        <div className="text-[10px] text-meta">{kindInfo(kindFromCode(l.kind)).label}</div>
      </td>
      <td className="py-2 pr-8 text-foreground">
        {formatPrice(BigInt(l.price), l.currency === 1 ? "QUSDC" : "QIE")}
      </td>
      <td className="py-2 pr-8 text-right text-foreground">{l.sales + l.deploys || "-"}</td>
      <td className="py-2 pr-8">
        <NetworkPill testnet={l.testnet} name={l.chain} />
      </td>
      <td className="py-2.5">
        <span className={live ? "text-success" : "text-meta"}>{live ? "Live" : "Unlisted"}</span>
      </td>
      <td aria-hidden />
    </tr>
  );
}

const KINDS: Array<[string, string, ActivityEvent["kind"][]]> = [
  ["all", "All", []],
  ["deploy", "Deploys", ["deploy"]],
  ["market", "Marketplace", ["listing", "sale", "deploy-sale", "tip", "purchase"]],
  ["label", "Labels", ["label"]],
  ["app", "Apps", ["app"]],
];

function ActivityTab({
  timeline,
  stamps,
  day,
  setDay,
}: {
  timeline: ActivityEvent[];
  stamps: number[];
  day: number | null;
  setDay: (d: number | null) => void;
}) {
  const [kind, setKind] = useState("all");
  const [limit, setLimit] = useState(20);
  const kinds = KINDS.find((k) => k[0] === kind)?.[2] ?? [];
  const rows = timeline.filter(
    (e) =>
      (kinds.length === 0 || kinds.includes(e.kind)) && (day === null || dayStart(e.at) === day),
  );
  useEffect(() => setLimit(20), [kind, day]);

  // Grouped under a date heading, newest first.
  const groups: Array<{ day: number; items: ActivityEvent[] }> = [];
  for (const e of rows.slice(0, limit)) {
    const d = dayStart(e.at);
    const last = groups[groups.length - 1];
    if (last && last.day === d) last.items.push(e);
    else groups.push({ day: d, items: [e] });
  }

  return (
    <div className="space-y-5">
      {stamps.length > 0 && (
        <Card title="Heatmap" icon={Flame} note="Click a day to filter the timeline">
          <ActivityHeatmap timestamps={stamps} selected={day} onSelect={setDay} />
        </Card>
      )}
      <Card title="Timeline" icon={Sparkles} note={`${rows.length} events`}>
        <Toolbar>
          <div className="flex flex-wrap gap-1">
            {KINDS.map(([key, label, ks]) => {
              const n = ks.length
                ? timeline.filter((e) => ks.includes(e.kind)).length
                : timeline.length;
              if (key !== "all" && n === 0) return null;
              return (
                <button
                  key={key}
                  onClick={() => setKind(key)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 font-mono text-[10.5px]",
                    kind === key
                      ? "border-primary bg-primary/15 text-primary"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label} <span className="text-meta">{n}</span>
                </button>
              );
            })}
          </div>
          {day !== null && (
            <button
              onClick={() => setDay(null)}
              className="rounded-full border border-foreground/40 px-2.5 py-1 font-mono text-[10.5px] text-foreground"
            >
              {new Date(day).toLocaleDateString(undefined, {
                timeZone: "UTC",
                month: "short",
                day: "numeric",
              })}{" "}
              ×
            </button>
          )}
        </Toolbar>
        {groups.length === 0 ? (
          <Empty>Nothing matches.</Empty>
        ) : (
          <div className="space-y-4">
            {groups.map((g) => (
              <div key={g.day}>
                <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-meta">
                  {new Date(g.day).toLocaleDateString(undefined, {
                    timeZone: "UTC",
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                </div>
                <ol className="divide-y divide-border/60">
                  {g.items.map((e) => (
                    <EventRow key={e.key ?? `${e.kind}:${e.at}`} event={e} />
                  ))}
                </ol>
              </div>
            ))}
          </div>
        )}
        {rows.length > limit && (
          <button
            onClick={() => setLimit((l) => l + 20)}
            className="mt-4 w-full rounded-md border border-border py-2 font-mono text-[10.5px] text-muted-foreground hover:border-primary hover:text-primary"
          >
            Show more ({rows.length - limit} left)
          </button>
        )}
      </Card>
    </div>
  );
}

function AchievementsTab({ achievements }: { achievements: Achievement[] }) {
  const [show, setShow] = useState<"all" | "earned" | "locked">("all");
  const earned = achievements.filter((a) => a.earned).length;
  const list = achievements.filter(
    (a) => show === "all" || (show === "earned" ? a.earned : !a.earned),
  );
  return (
    <Card title="Achievements" icon={Award} note={`${earned} of ${achievements.length} earned`}>
      <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-surface-2">
        <div
          className="h-full rounded-full bg-primary transition-all"
          style={{ width: `${(earned / Math.max(1, achievements.length)) * 100}%` }}
        />
      </div>
      <Toolbar>
        <Segmented
          value={show}
          onChange={setShow}
          options={[
            ["all", "All"],
            ["earned", "Earned"],
            ["locked", "In progress"],
          ]}
        />
      </Toolbar>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {list.map((a) => (
          <div
            key={a.id}
            className={cn(
              "rounded-lg border px-2.5 py-2",
              a.earned ? "border-primary/40 bg-primary/5" : "border-border bg-background/40",
            )}
          >
            <AchievementRow a={a} />
          </div>
        ))}
      </div>
    </Card>
  );
}

// ───────────────────────────────────────────────────────────── pieces

function StandingChip({ model }: { model: Model }) {
  const s = model.standing;
  return (
    <a
      href={docsHref("/docs/leaderboard")}
      className="min-w-[10rem] rounded-lg border border-primary/30 bg-primary/5 px-2.5 py-1.5 hover:border-primary/60"
      title="How standing is worked out"
    >
      <div className="flex items-center justify-between gap-3 font-mono text-[10px] uppercase tracking-wider">
        <span className="text-primary">{TIER_LABEL[s.tier]}</span>
        <span className="text-meta">{s.rank ? `#${s.rank.rank} of ${s.rank.of}` : "Unranked"}</span>
      </div>
      {s.points > 0 && (
        <div className="font-mono text-xs font-semibold text-foreground">
          {s.points} <span className="text-[10px] font-normal text-meta">points</span>
        </div>
      )}
      <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-2">
        <div className="h-full rounded-full bg-primary" style={{ width: `${s.progress * 100}%` }} />
      </div>
    </a>
  );
}

function StandingDetail({ model }: { model: Model }) {
  const s = model.standing;
  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between">
        <span className="font-mono text-lg font-bold text-foreground">{TIER_LABEL[s.tier]}</span>
        {s.points > 0 && (
          <span className="font-mono text-xs text-muted-foreground">{s.points} points</span>
        )}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
        <div className="h-full rounded-full bg-primary" style={{ width: `${s.progress * 100}%` }} />
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {s.next ? `${s.next.at - s.points} to ${TIER_LABEL[s.next.tier]}` : "Top tier"}
        {s.rank ? ` · #${s.rank.rank} of ${s.rank.of}` : ""}
      </p>
      <a
        href={docsHref("/docs/leaderboard")}
        className="inline-flex items-center gap-1 font-mono text-[10.5px] text-primary hover:underline"
      >
        How points work <ArrowUpRight className="h-3 w-3" />
      </a>
    </div>
  );
}

function AchievementRow({ a }: { a: Achievement }) {
  const Icon = a.earned ? ACHIEVEMENT_ICON[a.group] : Lock;
  return (
    <div className="flex gap-2">
      <span
        className={cn(
          "flex h-6 w-6 shrink-0 items-center justify-center rounded-full",
          a.earned ? "bg-primary/15 text-primary" : "bg-surface-2 text-meta",
        )}
      >
        <Icon className="h-3 w-3" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-mono text-xs font-semibold text-foreground">{a.title}</span>
          {!a.earned && (
            <span className="shrink-0 font-mono text-[10px] text-meta">
              {Math.min(a.current, a.target)}/{a.target}
            </span>
          )}
        </div>
        <p className="line-clamp-1 text-[10.5px] text-muted-foreground" title={a.description}>
          {a.description}
        </p>
        {!a.earned && (
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-primary/70"
              style={{ width: `${Math.min(100, (a.current / a.target) * 100)}%` }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function EventRow({ event }: { event: ActivityEvent }) {
  const Icon = ICON[event.kind];
  const body = (
    <div className="flex items-start gap-3 py-2.5">
      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-muted-foreground">
        <Icon className="h-3 w-3" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate font-mono text-xs text-foreground group-hover:text-primary">
          {event.title}
        </div>
        {(event.detail || event.counterparty) && (
          <div className="flex min-w-0 gap-1 font-mono text-[10px] text-muted-foreground">
            {event.detail && <span className="shrink-0">{event.detail}</span>}
            {event.detail && event.counterparty && <span aria-hidden>·</span>}
            {event.counterparty && <WalletText address={event.counterparty} />}
          </div>
        )}
      </div>
      <span className="shrink-0 font-mono text-[10px] text-meta">
        {timeAgo(new Date(event.at).toISOString())}
      </span>
    </div>
  );
  if (!event.href) return <li>{body}</li>;
  return (
    <li>
      {event.external ? (
        <a href={event.href} target="_blank" rel="noreferrer" className="group block">
          {body}
        </a>
      ) : (
        <Link to={event.href} className="group block">
          {body}
        </Link>
      )}
    </li>
  );
}

function Card({
  title,
  icon: Icon,
  note,
  action,
  children,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  note?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-border bg-surface p-3 sm:p-4">
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider text-foreground">
          <Icon className="h-3.5 w-3.5 text-primary" /> {title}
        </h3>
        {action ?? (note ? <span className="font-mono text-[10px] text-meta">{note}</span> : null)}
      </div>
      {children}
    </section>
  );
}

function Kpi({
  icon: Icon,
  label,
  value,
  sub,
  onClick,
  href,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string | null;
  sub: string | null;
  onClick?: () => void;
  href?: string;
}) {
  const inner = (
    <>
      <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-meta">
        <Icon className="h-3 w-3" /> {label}
      </div>
      {value === null ? (
        <Skeleton className="mt-1.5 h-5 w-14" />
      ) : (
        <div className="mt-1 truncate font-mono text-base font-bold text-foreground">{value}</div>
      )}
      {sub === null ? (
        <Skeleton className="mt-1 h-3 w-24" />
      ) : (
        <div className="mt-0.5 truncate text-[10.5px] text-muted-foreground">{sub}</div>
      )}
    </>
  );
  const cls =
    "block w-full rounded-lg border border-border bg-surface px-3 py-2.5 text-left transition hover:border-primary/50";
  return href ? (
    <a href={href} className={cls}>
      {inner}
    </a>
  ) : (
    <button onClick={onClick} className={cls}>
      {inner}
    </button>
  );
}

function Stat({
  label,
  value,
  action,
}: {
  label: string;
  value: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-border bg-surface px-3 py-2.5">
      <div className="font-mono text-[10px] uppercase tracking-wider text-meta">{label}</div>
      <div className="mt-1 truncate font-mono text-sm font-bold text-foreground">{value}</div>
      {action && <div className="mt-1 font-mono text-[10.5px]">{action}</div>}
    </div>
  );
}

function Count({ n, of }: { n: number; of?: number }) {
  // A zero badge says nothing the empty tab does not.
  if (n === 0) return null;
  return (
    <span className="ml-1.5 rounded bg-surface-2 px-1.5 py-0.5 text-[10px] text-meta">
      {of !== undefined ? `${n}/${of}` : n}
    </span>
  );
}

function NetworkPill({ testnet, name }: { testnet: boolean; name: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
      <span className={cn("h-1.5 w-1.5 rounded-full", testnet ? "bg-warning" : "bg-success")} />
      {name.replace("QIE ", "")}
    </span>
  );
}

function Toolbar({ children }: { children: React.ReactNode }) {
  return <div className="mb-3 flex flex-wrap items-center gap-2">{children}</div>;
}

function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}) {
  return (
    <label className="flex min-w-[14rem] flex-1 items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 focus-within:border-primary">
      <Search className="h-3.5 w-3.5 text-meta" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-full bg-transparent font-mono text-[10.5px] text-foreground outline-none placeholder:text-meta"
      />
    </label>
  );
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<[T, string]>;
}) {
  return (
    <div className="inline-flex rounded-md border border-border bg-background p-0.5">
      {options.map(([v, label]) => (
        <button
          key={v}
          onClick={() => onChange(v)}
          aria-pressed={value === v}
          className={cn(
            "rounded px-2.5 py-1 font-mono text-[10.5px] transition",
            value === v
              ? "bg-surface-2 text-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Pager({
  page,
  pages,
  setPage,
}: {
  page: number;
  pages: number;
  setPage: (p: number) => void;
}) {
  if (pages <= 1) return null;
  return (
    <div className="mt-3 flex items-center justify-end gap-2 font-mono text-[10.5px] text-muted-foreground">
      <button
        onClick={() => setPage(Math.max(0, page - 1))}
        disabled={page === 0}
        className="rounded border border-border p-1 hover:text-foreground disabled:opacity-40"
        aria-label="Previous page"
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </button>
      Page {page + 1} of {pages}
      <button
        onClick={() => setPage(Math.min(pages - 1, page + 1))}
        disabled={page >= pages - 1}
        className="rounded border border-border p-1 hover:text-foreground disabled:opacity-40"
        aria-label="Next page"
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function QuickAction({
  to,
  icon: Icon,
  primary,
  children,
}: {
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  primary?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-mono text-[10px] transition",
        primary
          ? "bg-primary text-primary-foreground hover:bg-primary-hover"
          : "border border-border text-foreground hover:border-primary hover:text-primary",
      )}
    >
      <Icon className="h-3 w-3" /> {children}
    </Link>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center font-mono text-[10.5px] text-muted-foreground">
      {children}
    </div>
  );
}

function Skeleton({ className }: { className?: string }) {
  return <span className={cn("block animate-pulse rounded bg-surface-2", className)} />;
}

function LoadingTab() {
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Skeleton className="h-64 rounded-xl" />
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

function amountsText(a: Record<"QIE" | "QUSDC", bigint>): string {
  const parts: string[] = [];
  if (a.QUSDC > 0n) parts.push(`${formatAmount(a.QUSDC, "QUSDC")} QUSDC`);
  if (a.QIE > 0n) parts.push(`${formatAmount(a.QIE, "QIE")} QIE`);
  return parts.join(" + ") || "0";
}

function earnedText(model: Model): string {
  if (!model.earningsAvailable) return "Earnings unavailable right now";
  const earned = model.earnedMainnet.QIE > 0n || model.earnedMainnet.QUSDC > 0n;
  return earned ? amountsText(model.earnedMainnet) : "No sales yet";
}

/** The marketplace card's headline: earnings once there are any, otherwise
 *  how many listings are live, never a bare zero. */
function earningsHeadline(model: Model): string {
  if (!model.earningsAvailable) return `${model.activeListings} live`;
  const earned = model.earnedMainnet.QIE > 0n || model.earnedMainnet.QUSDC > 0n;
  return earned ? amountsText(model.earnedMainnet) : `${model.activeListings} live`;
}

function marketplaceSub(model: Model): string {
  if (!model.earningsAvailable) return "Earnings unavailable right now";
  const earned = model.earnedMainnet.QIE > 0n || model.earnedMainnet.QUSDC > 0n;
  if (earned) return `${model.sales + model.paidDeploys} sales · ${model.activeListings} live`;
  return model.listings.length > 0 ? "Listings, no sales yet" : "Nothing listed yet";
}

function CopyAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        void navigator.clipboard.writeText(address);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="inline-flex items-center gap-1 hover:text-primary"
      title={address}
    >
      {shortAddr(address)}
      {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
    </button>
  );
}

function ShareProfile({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        void navigator.clipboard.writeText(`${window.location.origin}/dev/${address}`);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="inline-flex items-center gap-1 hover:text-primary"
    >
      {copied ? <Check className="h-3 w-3 text-success" /> : <Share2 className="h-3 w-3" />}
      {copied ? "Link copied" : "Share profile"}
    </button>
  );
}

// Re-exported for pages that show a builder inline.
export { BuilderName };

/** Anything at all to show in the headline numbers. */
function hasActivity(model: Model): boolean {
  return (
    model.contracts > 0 ||
    model.listings.length > 0 ||
    model.labels.length > 0 ||
    (model.txCount ?? 0) > 0
  );
}
