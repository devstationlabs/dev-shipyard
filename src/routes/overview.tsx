import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { formatDistanceToNow } from "date-fns";
import { ArrowDownRight, ArrowUpRight, Minus, RefreshCw, Rocket } from "lucide-react";
import { BuilderName } from "@/components/builder/BuilderName";
import { useProjects } from "@/lib/data/projects";
import { TEMPLATES, templateLabel } from "@/lib/data/templates";
import {
  DEFAULT_GAS_GWEI,
  SUPPORTED_CHAINS,
  chainConfig,
  qieMainnet,
  qieTestnet,
} from "@/lib/chains";
import { formatGas } from "@/lib/format-gas";
import { useActiveChain } from "@/hooks/useActiveChain";
import { useCombinedDeployStats } from "@/hooks/useProjectRegistry";
import { useBuilderOverview } from "@/hooks/useBuilderOverview";
import { useMarketplace } from "@/hooks/useMarketplace";
import { getAllDeploymentsCombined, getNetworkStatus } from "@/lib/api/chain.functions";
import { isContractConfigured, projectRegistryAddress } from "@/lib/contracts";
import { slugForChainId } from "@/lib/explorer/network";
import { shortAddr } from "@/lib/explorer/format";
import { cn } from "@/lib/utils";

// The console's front page: an analytics dashboard of DevStation on QIE.
//
// Every figure is read from the chain (the registries' records, the networks'
// RPC) or the marketplace contract. Nothing is shown until it has been read: a
// figure still loading is a placeholder, and one that could not be read is a
// dash, never a 0 that reads as a real answer.

export const Route = createFileRoute("/overview")({
  head: () => ({
    meta: [
      { title: "Overview: DevStation" },
      {
        name: "description",
        content:
          "DevStation on QIE: deployments, builders, templates and network health, with your own work alongside.",
      },
    ],
  }),
  component: Overview,
});

type Range = 7 | 30 | 90;
type NetFilter = "all" | number;

const DAY = 86_400;

/** Chart series, one per network. Colours come from --series-<chainId> in
 *  styles.css, validated for colour-blind separation and contrast on both
 *  themes. */
const SERIES_LABEL: Record<number, string> = {
  [qieMainnet.id]: "Mainnet",
  [qieTestnet.id]: "Testnet",
};
const seriesColor = (id: number) => (SERIES_LABEL[id] ? `var(--series-${id})` : "var(--primary)");
const seriesLabel = (id: number) => SERIES_LABEL[id] ?? chainConfig(id).name;

function templateName(id: string, chainId: number): string {
  if (!id || id === "custom") return "Custom contract";
  const t = TEMPLATES.find((x) => x.id === id);
  return t ? templateLabel(t, chainId) : id;
}

interface Deployment {
  chainId: number;
  contractAddress: string;
  templateId: string;
  projectName: string;
  deployer: string;
  txHash: string;
  timestamp: number;
}

function Overview() {
  const account = useAccount();
  // The server cannot see this browser's wallet: wallet panels wait for mount.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const address = mounted && account.isConnected ? account.address : undefined;
  const { chainId } = useActiveChain();
  const [range, setRange] = useState<Range>(30);
  const [net, setNet] = useState<NetFilter>("all");

  const stats = useCombinedDeployStats();
  const builder = useBuilderOverview(address);
  const market = useMarketplace();
  const localProjects = useProjects((s) => s.projects);

  const registries = useMemo(
    () =>
      SUPPORTED_CHAINS.map((c) => ({
        chainId: c.id,
        registry: projectRegistryAddress(c.id),
      })).filter((c) => isContractConfigured(c.registry)),
    [],
  );
  const feed = useQuery({
    queryKey: ["ecosystem-feed", registries.map((r) => `${r.chainId}:${r.registry}`).join(",")],
    queryFn: () => getAllDeploymentsCombined({ data: { chains: registries } }),
    enabled: registries.length > 0,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  const statuses = useQueries({
    queries: SUPPORTED_CHAINS.map((c) => ({
      queryKey: ["network-status", c.id],
      queryFn: () => getNetworkStatus({ data: { chainId: c.id } }),
      refetchInterval: 15_000,
      staleTime: 10_000,
    })),
  });

  // --- derived ---------------------------------------------------------------
  // Day boundaries move once a minute, not on every render.
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 60_000);
    return () => clearInterval(t);
  }, []);
  const all: Deployment[] = useMemo(
    () =>
      (feed.data?.deployments ?? []).flatMap((d) =>
        typeof d.chainId === "number" ? [{ ...d, chainId: d.chainId }] : [],
      ),
    [feed.data],
  );
  const scoped = useMemo(
    () => (net === "all" ? all : all.filter((d) => d.chainId === net)),
    [all, net],
  );
  const start = now - range * DAY;
  const current = useMemo(() => scoped.filter((d) => d.timestamp >= start), [scoped, start]);
  const previous = useMemo(
    () => scoped.filter((d) => d.timestamp >= start - range * DAY && d.timestamp < start),
    [scoped, start, range],
  );
  const buildersNow = new Set(current.map((d) => d.deployer.toLowerCase()));
  const buildersPrev = new Set(previous.map((d) => d.deployer.toLowerCase()));
  const newBuilders = useMemo(() => {
    const first = new Map<string, number>();
    for (const d of scoped) {
      const k = d.deployer.toLowerCase();
      if (!first.has(k) || d.timestamp < first.get(k)!) first.set(k, d.timestamp);
    }
    return [...first.values()].filter((t) => t >= start).length;
  }, [scoped, start]);

  // Daily buckets for the range: per network for the chart, totals for sparks.
  const days = useMemo(() => {
    const first = Math.floor((now - (range - 1) * DAY) / DAY) * DAY;
    const out = Array.from({ length: range }, (_, i) => ({
      day: first + i * DAY,
      byChain: {} as Record<number, number>,
      builders: new Set<string>(),
    }));
    for (const d of scoped) {
      const idx = Math.floor((d.timestamp - first) / DAY);
      if (idx < 0 || idx >= range) continue;
      out[idx].byChain[d.chainId] = (out[idx].byChain[d.chainId] ?? 0) + 1;
      out[idx].builders.add(d.deployer.toLowerCase());
    }
    return out;
  }, [scoped, range, now]);
  const dailyTotals = days.map((d) => Object.values(d.byChain).reduce((a, b) => a + b, 0));
  const dailyBuilders = days.map((d) => d.builders.size);

  const topTemplates = useMemo(() => {
    const counts = new Map<string, { id: string; chainId: number; n: number }>();
    for (const d of current) {
      const key = d.templateId || "custom";
      const e = counts.get(key) ?? { id: key, chainId: d.chainId, n: 0 };
      e.n++;
      counts.set(key, e);
    }
    return [...counts.values()].sort((a, b) => b.n - a.n).slice(0, 6);
  }, [current]);
  const topBuilders = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of current) {
      const k = d.deployer.toLowerCase();
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [current]);
  const recent = useMemo(
    () => [...scoped].sort((a, b) => b.timestamp - a.timestamp).slice(0, 8),
    [scoped],
  );

  const onlineCount = statuses.filter((s) => s.data?.status === "online").length;
  const statusesLoading = statuses.some((s) => s.isLoading);
  const liveListings = market.summaries.filter((s) => s.active && !s.hidden);
  const sales = liveListings.reduce((n, s) => n + s.sales + s.deploys, 0);
  const usersUnknown = stats.chains.length > 0 && stats.chains.every((c) => c.users === null);
  const myCount = useMemo(() => {
    if (!address || builder.isLoading) return null;
    const onChain = (builder.data?.chains ?? []).reduce(
      (n, c) => n + (c.deployments?.items?.length ?? 0),
      0,
    );
    const local = localProjects.filter(
      (p) => !p.deployer || p.deployer.toLowerCase() === address.toLowerCase(),
    ).length;
    return Math.max(onChain, local);
  }, [address, builder.isLoading, builder.data, localProjects]);
  const myInPeriod = address
    ? current.filter((d) => d.deployer.toLowerCase() === address.toLowerCase()).length
    : 0;

  const refreshing =
    stats.fetching || feed.isFetching || builder.isFetching || statuses.some((s) => s.isFetching);
  const refreshAll = () => {
    void stats.refetch();
    void feed.refetch();
    void builder.refetch();
    void market.refetchSummaries();
    statuses.forEach((s) => void s.refetch());
  };
  const feedLoading = feed.isLoading && registries.length > 0;
  const chartSeries = net === "all" ? [qieMainnet.id, qieTestnet.id] : [net];

  return (
    <div className="mx-auto w-full max-w-[1440px] px-5 py-6 sm:px-8 lg:px-10">
      {/* Toolbar */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Overview</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            DevStation activity on QIE
            {stats.updatedAt > 0 &&
              ` · updated ${formatDistanceToNow(stats.updatedAt, { addSuffix: true })}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label="Network"
            value={String(net)}
            onChange={(v) => setNet(v === "all" ? "all" : Number(v))}
            options={[
              ["all", "All networks"],
              [String(qieMainnet.id), "Mainnet"],
              [String(qieTestnet.id), "Testnet"],
            ]}
          />
          <Segmented
            label="Range"
            value={String(range)}
            onChange={(v) => setRange(Number(v) as Range)}
            options={[
              ["7", "7d"],
              ["30", "30d"],
              ["90", "90d"],
            ]}
          />
          <button
            onClick={refreshAll}
            disabled={refreshing}
            aria-label="Refresh"
            title="Refresh"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground disabled:opacity-60"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
          </button>
          <Link
            to="/launchkit/deploy"
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            <Rocket className="h-3.5 w-3.5" /> Deploy
          </Link>
        </div>
      </div>

      {/* KPI cards */}
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard
          label="Deployments"
          sub={`Last ${range} days vs the ${range} before`}
          loading={feedLoading}
          value={feed.isError ? "—" : current.length.toLocaleString()}
          delta={feed.isError ? undefined : change(current.length, previous.length)}
          spark={feed.isError ? undefined : dailyTotals}
        />
        <KpiCard
          label="Active builders"
          sub={newBuilders > 0 ? `${newBuilders} new this period` : `Last ${range} days`}
          loading={feedLoading}
          value={feed.isError ? "—" : buildersNow.size.toLocaleString()}
          delta={feed.isError ? undefined : change(buildersNow.size, buildersPrev.size)}
          spark={feed.isError ? undefined : dailyBuilders}
        />
        <KpiCard
          label="Contracts, all time"
          sub={
            usersUnknown || stats.error
              ? "From DevStation's registries"
              : `${stats.uniqueDeployers.toLocaleString()} builders all time`
          }
          loading={stats.loading}
          value={
            !stats.onChain || stats.error || stats.totalDeployments === null
              ? "—"
              : stats.totalDeployments.toLocaleString()
          }
        />
        <KpiCard
          label="Marketplace listings"
          sub={
            market.configured
              ? `${sales.toLocaleString()} sales · ${TEMPLATES.length} official templates`
              : "On QIE Mainnet"
          }
          loading={market.configured && market.loading}
          value={market.configured ? liveListings.length.toLocaleString() : "—"}
        />
      </div>

      {/* Chart + top templates */}
      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card
          className="xl:col-span-2"
          title="Deployments per day"
          sub={`Contracts recorded through DevStation, last ${range} days`}
          right={<Legend ids={chartSeries} />}
        >
          {feedLoading ? (
            <div className="h-[240px] animate-pulse rounded-md bg-surface-2/60" />
          ) : feed.isError ? (
            <Unavailable />
          ) : (
            <DailyChart days={days} series={chartSeries} />
          )}
        </Card>

        <Card title="Top templates" sub={`By deployments, last ${range} days`}>
          {feedLoading ? (
            <ListSkeleton />
          ) : topTemplates.length === 0 ? (
            <Quiet>No deployments in this period.</Quiet>
          ) : (
            <RankedBars
              rows={topTemplates.map((t) => ({
                key: t.id,
                label: templateName(t.id, t.chainId),
                value: t.n,
              }))}
            />
          )}
        </Card>
      </div>

      {/* Recent deployments + top builders */}
      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card
          className="xl:col-span-2"
          title="Recent deployments"
          right={
            <Link
              to="/explorer/$network"
              params={{ network: slugForChainId(net === "all" ? chainId : net) }}
              className="text-xs font-medium text-primary hover:underline"
            >
              View all
            </Link>
          }
          flush
        >
          {feedLoading ? (
            <div className="px-5 pb-5">
              <ListSkeleton />
            </div>
          ) : feed.isError ? (
            <Unavailable />
          ) : recent.length === 0 ? (
            <Quiet>No deployments recorded yet.</Quiet>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-sm">
                <thead>
                  <tr className="border-y border-border bg-surface-2/40 text-left text-[10.5px] uppercase tracking-wide text-meta">
                    <th className="px-5 py-2 font-medium">Project</th>
                    <th className="px-3 py-2 font-medium">Template</th>
                    <th className="px-3 py-2 font-medium">Network</th>
                    <th className="px-3 py-2 font-medium">Builder</th>
                    <th className="px-3 py-2 font-medium">Contract</th>
                    <th className="px-5 py-2 text-right font-medium">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {recent.map((d) => (
                    <tr key={`${d.chainId}:${d.txHash}`} className="hover:bg-surface-2/40">
                      <td className="max-w-[200px] truncate px-5 py-2.5 font-medium text-foreground">
                        {d.projectName || "Untitled"}
                      </td>
                      <td className="max-w-[160px] truncate px-3 py-2.5 text-muted-foreground">
                        {templateName(d.templateId, d.chainId)}
                      </td>
                      <td className="px-3 py-2.5">
                        <NetworkBadge chainId={d.chainId} />
                      </td>
                      <td className="max-w-[160px] px-3 py-2.5 text-muted-foreground">
                        <BuilderName address={d.deployer} className="truncate hover:text-primary" />
                      </td>
                      <td className="px-3 py-2.5">
                        <Link
                          to="/explorer/$network/address/$hash"
                          params={{ network: slugForChainId(d.chainId), hash: d.contractAddress }}
                          className="font-mono text-xs text-primary hover:underline"
                          title={d.contractAddress}
                        >
                          {shortAddr(d.contractAddress)}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-right text-xs tabular-nums text-meta">
                        {d.timestamp > 0
                          ? formatDistanceToNow(d.timestamp * 1000, { addSuffix: true })
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card
          title="Top builders"
          sub={`By deployments, last ${range} days`}
          right={
            <Link to="/leaderboard" className="text-xs font-medium text-primary hover:underline">
              Leaderboard
            </Link>
          }
        >
          {feedLoading ? (
            <ListSkeleton />
          ) : topBuilders.length === 0 ? (
            <Quiet>No deployments in this period.</Quiet>
          ) : (
            <ol className="space-y-3">
              {topBuilders.map(([who, n], i) => (
                <li key={who} className="flex items-center gap-3 text-sm">
                  <span className="w-4 text-right text-xs tabular-nums text-meta">{i + 1}</span>
                  <span className="min-w-0 flex-1 truncate">
                    <BuilderName
                      address={who}
                      avatar
                      className="text-foreground hover:text-primary"
                    />
                  </span>
                  <span className="tabular-nums text-muted-foreground">{n}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>

      {/* Networks + your account */}
      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2" title="Network status" flush>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-y border-border bg-surface-2/40 text-left text-[10.5px] uppercase tracking-wide text-meta">
                  <th className="px-5 py-2 font-medium">Network</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Latest block</th>
                  <th className="px-3 py-2 text-right font-medium">Gas price</th>
                  <th className="px-5 py-2 text-right font-medium">Chain ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {SUPPORTED_CHAINS.map((c, i) => {
                  const q = statuses[i];
                  const s = q.data;
                  const online = s?.status === "online";
                  const gas = formatGas(
                    s && "gasPrice" in s ? (s as { gasPrice?: string }).gasPrice : undefined,
                    s?.gasPriceGwei ?? DEFAULT_GAS_GWEI,
                  );
                  return (
                    <tr key={c.id}>
                      <td className="px-5 py-3 font-medium text-foreground">
                        {c.name}
                        {c.id === chainId && (
                          <span className="ml-2 rounded bg-primary/10 px-1.5 py-px text-[10px] font-medium text-primary">
                            Selected
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <StatusBadge state={q.isLoading ? "loading" : online ? "up" : "down"} />
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-foreground">
                        {online ? `#${s!.blockNumber.toLocaleString()}` : "—"}
                      </td>
                      <td className="px-3 py-3 text-right text-xs tabular-nums text-muted-foreground">
                        {online ? gas.text : "—"}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-xs text-meta">{c.id}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="border-t border-border px-5 py-2.5 text-xs text-meta">
            {statusesLoading
              ? "Checking networks…"
              : `${onlineCount} of ${SUPPORTED_CHAINS.length} networks reachable · checked every 15 seconds`}
          </p>
        </Card>

        <Card
          title="Your account"
          right={
            address ? (
              <Link to="/activity" className="text-xs font-medium text-primary hover:underline">
                Open dashboard
              </Link>
            ) : undefined
          }
        >
          {!address ? (
            <p className="text-sm text-muted-foreground">
              Connect a wallet from the sidebar to see your deployments here.
            </p>
          ) : (
            <div>
              <BuilderName
                address={address}
                avatar
                link={false}
                className="text-sm font-semibold text-foreground"
              />
              <dl className="mt-4 grid grid-cols-2 gap-4">
                <div>
                  <dt className="text-xs text-meta">Your contracts</dt>
                  <dd className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                    {myCount === null ? (
                      <span className="inline-block h-6 w-10 animate-pulse rounded bg-surface-2" />
                    ) : (
                      myCount.toLocaleString()
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-meta">Last {range} days</dt>
                  <dd className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                    {myInPeriod.toLocaleString()}
                  </dd>
                </div>
              </dl>
              <Link
                to="/dev/$address"
                params={{ address }}
                className="mt-4 inline-block text-xs font-medium text-primary hover:underline"
              >
                Public profile
              </Link>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

// --- numbers -------------------------------------------------------------------

/** Percentage change, or null when there is no earlier figure to compare. */
function change(now: number, before: number): number | null {
  if (before === 0) return now === 0 ? 0 : null;
  return ((now - before) / before) * 100;
}

// --- pieces --------------------------------------------------------------------

function Segmented({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Array<[string, string]>;
  onChange: (v: string) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex h-8 items-center rounded-md border border-border bg-surface p-0.5"
    >
      {options.map(([v, text]) => (
        <button
          key={v}
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cn(
            "h-full rounded px-2.5 text-xs font-medium transition",
            value === v
              ? "bg-surface-2 text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function Card({
  title,
  sub,
  right,
  children,
  className,
  flush,
}: {
  title: string;
  sub?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /** Content runs edge to edge (tables). */
  flush?: boolean;
}) {
  return (
    <section
      className={cn("flex min-w-0 flex-col rounded-lg border border-border bg-surface", className)}
    >
      <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          {sub && <p className="mt-0.5 text-xs text-meta">{sub}</p>}
        </div>
        {right && <div className="shrink-0">{right}</div>}
      </div>
      <div className={cn("flex-1", flush ? "" : "px-5 pb-5")}>{children}</div>
    </section>
  );
}

function KpiCard({
  label,
  value,
  sub,
  delta,
  spark,
  loading,
}: {
  label: string;
  value: string;
  sub: string;
  delta?: number | null;
  spark?: number[];
  loading?: boolean;
}) {
  return (
    <section className="min-w-0 rounded-lg border border-border bg-surface p-5">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      {loading ? (
        <>
          <div className="mt-3 h-8 w-20 animate-pulse rounded bg-surface-2" />
          <div className="mt-3 h-3 w-32 animate-pulse rounded bg-surface-2" />
        </>
      ) : (
        <>
          <div className="mt-2 flex items-end justify-between gap-3">
            <div className="flex items-baseline gap-2">
              <span className="text-[28px] font-semibold leading-none tracking-tight tabular-nums text-foreground">
                {value}
              </span>
              {delta !== undefined && <Delta value={delta} />}
            </div>
            {spark && <Sparkline values={spark} label={label} />}
          </div>
          <div className="mt-2 truncate text-xs text-meta">{sub}</div>
        </>
      )}
    </section>
  );
}

function Delta({ value }: { value: number | null }) {
  if (value === null) {
    return (
      <span className="text-xs font-medium text-success" title="Nothing in the previous period">
        new
      </span>
    );
  }
  const flat = Math.abs(value) < 0.5;
  const Icon = flat ? Minus : value > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 text-xs font-medium tabular-nums",
        flat ? "text-meta" : value > 0 ? "text-success" : "text-danger",
      )}
      title="Compared with the previous period"
    >
      <Icon className="h-3 w-3" aria-hidden />
      {flat ? "0%" : `${Math.abs(value).toFixed(0)}%`}
      <span className="sr-only">{value > 0 ? "up" : value < 0 ? "down" : "unchanged"}</span>
    </span>
  );
}

/** A small trend line: shape only (the card's number is the value). */
function Sparkline({ values, label }: { values: number[]; label: string }) {
  const w = 96;
  const h = 32;
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const pts = values.map((v, i) => [i * step, h - 2 - (v / max) * (h - 4)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join("");
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      className="shrink-0 text-primary"
      role="img"
      aria-label={`${label} per day`}
    >
      <path d={`${line}L${w},${h}L0,${h}Z`} fill="currentColor" opacity={0.12} />
      <path
        d={line}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Legend({ ids }: { ids: number[] }) {
  return (
    <div className="flex items-center gap-3 text-xs text-muted-foreground">
      {ids.map((id) => (
        <span key={id} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: seriesColor(id) }} />
          {seriesLabel(id)}
        </span>
      ))}
    </div>
  );
}

/** Deployments per day, stacked by network, with a readout for the hovered
 *  (or focused) day. A table of the same numbers is the Recent deployments
 *  list below. */
const PLOT_H = 220;

function DailyChart({
  days,
  series,
}: {
  days: Array<{ day: number; byChain: Record<number, number> }>;
  series: number[];
}) {
  const [hover, setHover] = useState<number | null>(null);
  const n = days.length;
  const totals = days.map((d) => series.reduce((s, id) => s + (d.byChain[id] ?? 0), 0));
  const rawMax = Math.max(1, ...totals);
  const step = rawMax <= 4 ? 1 : Math.ceil(rawMax / 4);
  const max = step * Math.ceil(rawMax / step);
  const ticks = Array.from({ length: max / step + 1 }, (_, i) => i * step);
  const fmt = (s: number) =>
    new Date(s * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const labelEvery = n <= 7 ? 1 : n <= 30 ? 5 : 15;
  const total = totals.reduce((a, b) => a + b, 0);

  return (
    <div>
      <div className="flex" style={{ height: PLOT_H }}>
        {/* y axis */}
        <div className="relative w-8 shrink-0">
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute right-2 translate-y-1/2 text-[10px] tabular-nums text-meta"
              style={{ bottom: `${(t / max) * 100}%` }}
            >
              {t}
            </span>
          ))}
        </div>
        {/* plot */}
        <div className="relative min-w-0 flex-1" onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <div
              key={t}
              className="absolute inset-x-0 border-t border-border/60"
              style={{ bottom: `${(t / max) * 100}%` }}
            />
          ))}
          <div className="absolute inset-0 flex items-end">
            {days.map((d, i) => (
              <button
                key={d.day}
                type="button"
                aria-label={`${fmt(d.day)}: ${totals[i]} deployments`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                className="group relative flex h-full min-w-0 flex-1 basis-0 flex-col items-center justify-end focus:outline-none"
              >
                <span
                  className={cn(
                    "absolute inset-0 rounded-sm",
                    hover === i ? "bg-surface-2/60" : "",
                  )}
                />
                {series.map((id, s) => {
                  const v = d.byChain[id] ?? 0;
                  if (!v) return null;
                  return (
                    <span
                      key={id}
                      className={cn(
                        "relative w-[64%] max-w-[28px]",
                        s === series.length - 1 && "rounded-t-[3px]",
                      )}
                      style={{
                        // Plot height in pixels, with a 2px surface gap
                        // between stacked segments.
                        height: Math.max(2, (v / max) * PLOT_H - 2),
                        marginTop: 2,
                        background: seriesColor(id),
                      }}
                    />
                  );
                })}
              </button>
            ))}
          </div>
          {hover !== null && (
            <div
              className="pointer-events-none absolute top-0 z-10 min-w-[150px] rounded-md border border-border bg-popover px-3 py-2 text-xs shadow-lg"
              style={
                hover > n / 2
                  ? { right: `${((n - hover - 0.5) / n) * 100}%`, marginRight: 12 }
                  : { left: `${((hover + 0.5) / n) * 100}%`, marginLeft: 12 }
              }
            >
              <div className="font-medium text-foreground">{fmt(days[hover].day)}</div>
              {series.map((id) => (
                <div
                  key={id}
                  className="mt-1 flex items-center justify-between gap-4 text-muted-foreground"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-sm" style={{ background: seriesColor(id) }} />
                    {seriesLabel(id)}
                  </span>
                  <span className="tabular-nums text-foreground">
                    {days[hover].byChain[id] ?? 0}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {/* x axis */}
      <div className="ml-8 mt-1.5 flex">
        {days.map((d, i) => (
          <span
            key={d.day}
            className="min-w-0 flex-1 basis-0 overflow-visible whitespace-nowrap text-center text-[10px] text-meta"
          >
            {i % labelEvery === 0 ? fmt(d.day) : ""}
          </span>
        ))}
      </div>
      {total === 0 && (
        <p className="mt-2 text-center text-xs text-meta">No deployments in this period.</p>
      )}
    </div>
  );
}

function RankedBars({ rows }: { rows: Array<{ key: string; label: string; value: number }> }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-3.5">
      {rows.map((r) => (
        <li key={r.key}>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="truncate text-foreground">{r.label}</span>
            <span className="tabular-nums text-muted-foreground">{r.value}</span>
          </div>
          <div className="mt-1.5 h-1.5 rounded-full bg-surface-2">
            <div
              className="h-1.5 rounded-full bg-primary"
              style={{ width: `${(r.value / max) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

function NetworkBadge({ chainId }: { chainId: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className="h-2 w-2 rounded-sm" style={{ background: seriesColor(chainId) }} />
      {seriesLabel(chainId)}
    </span>
  );
}

function StatusBadge({ state }: { state: "up" | "down" | "loading" }) {
  const { text, cls, dot } = {
    up: { text: "Operational", cls: "bg-success/10 text-success", dot: "bg-success" },
    down: { text: "Unreachable", cls: "bg-danger/10 text-danger", dot: "bg-danger" },
    loading: { text: "Checking", cls: "bg-surface-2 text-meta", dot: "animate-pulse bg-meta" },
  }[state];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-medium",
        cls,
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", dot)} />
      {text}
    </span>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="h-6 animate-pulse rounded bg-surface-2/70" />
      ))}
    </div>
  );
}

function Quiet({ children }: { children: React.ReactNode }) {
  return <p className="px-5 py-8 text-center text-sm text-meta">{children}</p>;
}

function Unavailable() {
  return (
    <p className="px-5 py-8 text-center text-sm text-meta">
      Couldn't read deployments just now. They refresh every minute.
    </p>
  );
}
