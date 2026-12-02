import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { formatDistanceToNow } from "date-fns";
import {
  ArrowDownRight,
  ArrowUpRight,
  Boxes,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Download,
  RefreshCw,
  Rocket,
  Search,
  UserPlus,
  Users,
} from "lucide-react";
import { BuilderName } from "@/components/builder/BuilderName";
import { TEMPLATES, templateLabel } from "@/lib/data/templates";
import {
  DEFAULT_GAS_GWEI,
  SUPPORTED_CHAINS,
  chainConfig,
  qieMainnet,
  qieTestnet,
} from "@/lib/chains";
import { formatGas } from "@/lib/format-gas";
import { useCombinedDeployStats } from "@/hooks/useProjectRegistry";
import { getAllDeploymentsCombined, getNetworkStatus } from "@/lib/api/chain.functions";
import { isContractConfigured, projectRegistryAddress } from "@/lib/contracts";
import { slugForChainId } from "@/lib/explorer/network";
import { shortAddr } from "@/lib/explorer/format";
import { cn } from "@/lib/utils";

// The console's front page: DevStation on QIE as a product dashboard.
//
// Layout follows a standard SaaS analytics page: a header with the period
// controls, a row of four KPI tiles, the main trend beside its breakdown, then
// the full deployments table beside the builders who made them.
//
// Every figure is read from the chain (DevStation's registries, the networks'
// RPC). Nothing is shown until it has been read: a figure still loading is a
// placeholder, and one that could not be read is a dash, never a 0.

export const Route = createFileRoute("/overview")({
  head: () => ({
    meta: [
      { title: "Overview: DevStation" },
      {
        name: "description",
        content: "DevStation on QIE: deployments, builders, templates and network health.",
      },
    ],
  }),
  component: Overview,
});

type Range = 7 | 30 | 90;
type NetFilter = "all" | number;

const DAY = 86_400;
const PAGE = 7;

const NET_LABEL: Record<number, string> = {
  [qieMainnet.id]: "Mainnet",
  [qieTestnet.id]: "Testnet",
};
const netColor = (id: number) => (NET_LABEL[id] ? `var(--series-${id})` : "var(--primary)");
const netLabel = (id: number) => NET_LABEL[id] ?? chainConfig(id).name;
/** Categorical slots in fixed order; anything past the fifth folds into Other. */
const CAT = ["var(--cat-1)", "var(--cat-2)", "var(--cat-3)", "var(--cat-4)", "var(--cat-5)"];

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
  // The server cannot see this browser's wallet: wallet parts wait for mount.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const address = mounted && account.isConnected ? account.address : undefined;
  const [range, setRange] = useState<Range>(30);
  const [net, setNet] = useState<NetFilter>("all");
  const [compare, setCompare] = useState(true);

  const stats = useCombinedDeployStats();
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
  const firstDay = Math.floor((now - (range - 1) * DAY) / DAY) * DAY;
  const prevFirstDay = firstDay - range * DAY;
  const current = useMemo(() => scoped.filter((d) => d.timestamp >= firstDay), [scoped, firstDay]);
  const previous = useMemo(
    () => scoped.filter((d) => d.timestamp >= prevFirstDay && d.timestamp < firstDay),
    [scoped, firstDay, prevFirstDay],
  );

  // Per-day series for this period and the one before it.
  const series = useMemo(() => {
    const bucket = () =>
      Array.from({ length: range }, () => ({ n: 0, builders: new Set<string>(), fresh: 0 }));
    const cur = bucket();
    const prev = bucket();
    const firstSeen = new Map<string, number>();
    for (const d of scoped) {
      const k = d.deployer.toLowerCase();
      if (!firstSeen.has(k) || d.timestamp < firstSeen.get(k)!) firstSeen.set(k, d.timestamp);
    }
    for (const d of scoped) {
      const i = Math.floor((d.timestamp - firstDay) / DAY);
      const j = Math.floor((d.timestamp - prevFirstDay) / DAY);
      const target = i >= 0 && i < range ? cur[i] : j >= 0 && j < range ? prev[j] : null;
      if (!target) continue;
      target.n++;
      target.builders.add(d.deployer.toLowerCase());
    }
    let newNow = 0;
    let newPrev = 0;
    for (const t of firstSeen.values()) {
      const i = Math.floor((t - firstDay) / DAY);
      const j = Math.floor((t - prevFirstDay) / DAY);
      if (i >= 0 && i < range) {
        cur[i].fresh++;
        newNow++;
      } else if (j >= 0 && j < range) {
        prev[j].fresh++;
        newPrev++;
      }
    }
    return { cur, prev, newNow, newPrev };
  }, [scoped, range, firstDay, prevFirstDay]);

  const buildersNow = new Set(current.map((d) => d.deployer.toLowerCase())).size;
  const buildersPrev = new Set(previous.map((d) => d.deployer.toLowerCase())).size;

  const totalAllTime =
    net === "all" && stats.onChain && !stats.error && stats.totalDeployments !== null
      ? Math.max(stats.totalDeployments, all.length)
      : feed.isSuccess
        ? scoped.length
        : null;
  const cumulative = useMemo(() => {
    if (totalAllTime === null) return [];
    let running = totalAllTime - current.length;
    return series.cur.map((d) => (running += d.n));
  }, [series.cur, totalAllTime, current.length]);

  const templates = useMemo(() => {
    const count = (list: Deployment[]) => {
      const m = new Map<string, { id: string; chainId: number; n: number }>();
      for (const d of list) {
        const key = d.templateId || "custom";
        const e = m.get(key) ?? { id: key, chainId: d.chainId, n: 0 };
        e.n++;
        m.set(key, e);
      }
      return m;
    };
    const cur = [...count(current).values()].sort((a, b) => b.n - a.n);
    const prev = count(previous);
    const top = cur.slice(0, CAT.length).map((t, i) => ({
      key: t.id,
      label: templateName(t.id, t.chainId),
      n: t.n,
      before: prev.get(t.id)?.n ?? 0,
      color: CAT[i],
    }));
    const rest = cur.slice(CAT.length);
    if (rest.length) {
      top.push({
        key: "other",
        label: `Other (${rest.length})`,
        n: rest.reduce((s, t) => s + t.n, 0),
        before: rest.reduce((s, t) => s + (prev.get(t.id)?.n ?? 0), 0),
        color: "var(--cat-other)",
      });
    }
    return top;
  }, [current, previous]);

  const topBuilders = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of current) {
      const k = d.deployer.toLowerCase();
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 7);
  }, [current]);

  const refreshing = stats.fetching || feed.isFetching || statuses.some((s) => s.isFetching);
  const refreshAll = () => {
    void stats.refetch();
    void feed.refetch();
    statuses.forEach((s) => void s.refetch());
  };
  const loading = feed.isLoading && registries.length > 0;
  const failed = feed.isError;
  const tag = `${range}D`;

  return (
    <div className="mx-auto w-full max-w-[1440px] px-4 py-5 sm:px-6 lg:px-8">
      {/* Header */}
      <header className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <div className="text-xs text-meta">DevStation · Overview</div>
          <h1 className="mt-1 truncate text-2xl font-semibold tracking-tight text-foreground">
            {address ? (
              <>
                Welcome back,{" "}
                <BuilderName address={address} link={false} className="text-foreground" />
              </>
            ) : (
              "Overview"
            )}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <NetworkPills statuses={statuses} />
          <button
            onClick={refreshAll}
            disabled={refreshing}
            aria-label="Refresh"
            title="Refresh"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-surface text-muted-foreground hover:text-foreground disabled:opacity-60"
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
      </header>

      {/* Period controls */}
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Segmented
          label="Range"
          value={String(range)}
          onChange={(v) => setRange(Number(v) as Range)}
          options={[
            ["7", "7D"],
            ["30", "30D"],
            ["90", "90D"],
          ]}
        />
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
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <button
            type="button"
            role="switch"
            aria-checked={compare}
            onClick={() => setCompare((c) => !c)}
            className={cn(
              "relative h-[18px] w-8 shrink-0 rounded-full p-0 transition-colors",
              compare ? "bg-primary" : "bg-surface-2 ring-1 ring-inset ring-border",
            )}
          >
            <span
              className={cn(
                "absolute left-0 top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-transform",
                compare ? "translate-x-[16px]" : "translate-x-[2px]",
              )}
            />
          </button>
          Compare to previous
        </label>
        {stats.updatedAt > 0 && (
          <span className="text-xs text-meta md:ml-auto">
            Updated {formatDistanceToNow(stats.updatedAt, { addSuffix: true })}
          </span>
        )}
      </div>

      {/* KPI row */}
      <div className="mt-4 grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
        <Kpi
          icon={Rocket}
          label="Deployments"
          tag={tag}
          loading={loading}
          value={failed ? "—" : current.length.toLocaleString()}
          delta={failed ? undefined : change(current.length, previous.length)}
          spark={failed ? undefined : { kind: "area", values: series.cur.map((d) => d.n) }}
        />
        <Kpi
          icon={Users}
          label="Active builders"
          tag={tag}
          loading={loading}
          value={failed ? "—" : buildersNow.toLocaleString()}
          delta={failed ? undefined : change(buildersNow, buildersPrev)}
          spark={
            failed ? undefined : { kind: "area", values: series.cur.map((d) => d.builders.size) }
          }
        />
        <Kpi
          icon={UserPlus}
          label="New builders"
          tag={tag}
          loading={loading}
          value={failed ? "—" : series.newNow.toLocaleString()}
          delta={failed ? undefined : change(series.newNow, series.newPrev)}
          spark={failed ? undefined : { kind: "bars", values: series.cur.map((d) => d.fresh) }}
        />
        <Kpi
          icon={Boxes}
          label="Contracts"
          tag="All time"
          loading={loading || (net === "all" && stats.loading)}
          value={totalAllTime === null ? "—" : totalAllTime.toLocaleString()}
          note={
            totalAllTime === null ? undefined : `+${current.length.toLocaleString()} this period`
          }
          spark={cumulative.length ? { kind: "area", values: cumulative } : undefined}
        />
      </div>

      {/* Trend + breakdown */}
      <div className="mt-3 grid gap-3 xl:grid-cols-3">
        <Panel className="xl:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4">
            <div>
              <h2 className="text-sm text-muted-foreground">Deployments per day</h2>
              {loading ? (
                <div className="mt-1.5 h-7 w-28 animate-pulse rounded bg-surface-2" />
              ) : (
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-2xl font-semibold tabular-nums tracking-tight text-foreground">
                    {failed ? "—" : current.length.toLocaleString()}
                  </span>
                  {!failed && <DeltaPill value={change(current.length, previous.length)} />}
                  <span className="text-xs text-meta">last {range} days</span>
                </div>
              )}
            </div>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3.5 rounded bg-primary" /> This period
              </span>
              {compare && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 border-t-2 border-dashed border-meta" /> Previous
                </span>
              )}
            </div>
          </div>
          <div className="px-2 pb-3 pt-2 sm:px-4">
            {loading ? (
              <div className="h-[236px] animate-pulse rounded-md bg-surface-2/60" />
            ) : failed ? (
              <Unavailable />
            ) : (
              <TrendChart
                firstDay={firstDay}
                values={series.cur.map((d) => d.n)}
                previous={compare ? series.prev.map((d) => d.n) : undefined}
              />
            )}
          </div>
        </Panel>

        <Panel>
          <div className="flex items-start justify-between gap-3 px-4 pt-4">
            <h2 className="text-sm text-muted-foreground">Deployments by template</h2>
            <span className="text-xs text-meta">Last {range} days</span>
          </div>
          <div className="flex flex-1 flex-col px-4 pb-4 pt-3">
            {loading ? (
              <div className="mx-auto h-[148px] w-[148px] animate-pulse rounded-full bg-surface-2/70" />
            ) : failed ? (
              <Unavailable />
            ) : templates.length === 0 ? (
              <Quiet>No deployments in this period.</Quiet>
            ) : (
              <>
                <Donut parts={templates} total={current.length} />
                <table className="mt-4 w-full text-xs">
                  <caption className="sr-only">Deployments by template</caption>
                  <tbody>
                    {templates.map((t) => (
                      <tr key={t.key} className="h-7">
                        <td className="max-w-0 pr-2">
                          <span className="flex min-w-0 items-center gap-2 text-foreground">
                            <span
                              className="h-2 w-2 shrink-0 rounded-sm"
                              style={{ background: t.color }}
                            />
                            <span className="truncate">{t.label}</span>
                          </span>
                        </td>
                        <td className="w-12 text-right tabular-nums text-meta">
                          {((t.n / Math.max(1, current.length)) * 100).toFixed(1)}%
                        </td>
                        <td className="w-10 text-right font-medium tabular-nums text-foreground">
                          {t.n}
                        </td>
                        <td className="w-14 text-right tabular-nums">
                          <DeltaText value={change(t.n, t.before)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </div>
        </Panel>
      </div>

      {/* Table + builders */}
      <div className="mt-3 grid gap-3 xl:grid-cols-3">
        <DeploymentsTable
          className="xl:col-span-2"
          rows={scoped}
          periodStart={firstDay}
          range={range}
          me={address}
          loading={loading}
          failed={failed}
          explorerNet={net === "all" ? qieMainnet.id : net}
        />

        <Panel>
          <div className="flex items-center justify-between gap-3 px-4 pt-4">
            <h2 className="text-sm text-muted-foreground">Top builders</h2>
            <Link to="/leaderboard" className="text-xs font-medium text-primary hover:underline">
              Leaderboard
            </Link>
          </div>
          <div className="px-4 pb-4 pt-3">
            {loading ? (
              <ListSkeleton />
            ) : failed ? (
              <Unavailable />
            ) : topBuilders.length === 0 ? (
              <Quiet>No deployments in this period.</Quiet>
            ) : (
              <ol className="divide-y divide-border/70">
                {topBuilders.map(([who, n], i) => (
                  <li key={who} className="flex items-center gap-3 py-2.5 text-sm">
                    <span className="w-4 shrink-0 text-right text-xs tabular-nums text-meta">
                      {i + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <BuilderName
                        address={who}
                        avatar
                        className="truncate text-foreground hover:text-primary"
                      />
                      <span className="mt-1 block h-1 rounded-full bg-surface-2">
                        <span
                          className="block h-1 rounded-full bg-primary/70"
                          style={{ width: `${(n / topBuilders[0][1]) * 100}%` }}
                        />
                      </span>
                    </span>
                    <span className="w-8 shrink-0 text-right font-medium tabular-nums text-foreground">
                      {n}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <div className="mt-auto border-t border-border px-4 pb-3 pt-3">
            <h3 className="text-xs text-meta">Networks</h3>
            <ul className="mt-1">
              {SUPPORTED_CHAINS.map((c, i) => {
                const q = statuses[i];
                const s = q.data;
                const up = s?.status === "online";
                const gas = formatGas(
                  s && "gasPrice" in s ? (s as { gasPrice?: string }).gasPrice : undefined,
                  s?.gasPriceGwei ?? DEFAULT_GAS_GWEI,
                );
                return (
                  <li key={c.id} className="flex items-center gap-2 py-1.5 text-xs">
                    <span
                      className="h-2 w-2 shrink-0 rounded-sm"
                      style={{ background: netColor(c.id) }}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate text-foreground">{c.name}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {up ? gas.text : "—"}
                    </span>
                    <span
                      className={cn(
                        "w-[78px] text-right font-medium",
                        q.isLoading ? "text-meta" : up ? "text-success" : "text-danger",
                      )}
                    >
                      {q.isLoading ? "Checking" : up ? "Operational" : "Unreachable"}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </Panel>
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

const fmtDay = (s: number) =>
  new Date(s * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });

// --- pieces --------------------------------------------------------------------

function Panel({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <section
      className={cn("flex min-w-0 flex-col rounded-lg border border-border bg-surface", className)}
    >
      {children}
    </section>
  );
}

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
              ? "bg-surface-2 text-foreground shadow-sm ring-1 ring-inset ring-border"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function NetworkPills({
  statuses,
}: {
  statuses: Array<{
    isLoading: boolean;
    data?: { status: string; blockNumber: number } | unknown;
  }>;
}) {
  return (
    <div className="flex h-8 items-center gap-3 rounded-md border border-border bg-surface px-2.5 text-xs">
      {SUPPORTED_CHAINS.map((c, i) => {
        const q = statuses[i];
        const s = q?.data as { status?: string; blockNumber?: number } | undefined;
        const up = s?.status === "online";
        const state = q?.isLoading ? "Checking" : up ? "Operational" : "Unreachable";
        return (
          <span
            key={c.id}
            className="inline-flex items-center gap-1.5"
            title={`${c.name}: ${state}`}
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                q?.isLoading ? "animate-pulse bg-meta" : up ? "bg-success" : "bg-danger",
              )}
              aria-hidden
            />
            <span className="text-muted-foreground">{netLabel(c.id)}</span>
            <span className="font-mono tabular-nums text-foreground">
              {up && s?.blockNumber ? `#${s.blockNumber.toLocaleString()}` : "—"}
            </span>
            <span className="sr-only">{state}</span>
          </span>
        );
      })}
    </div>
  );
}

function Kpi({
  icon: Icon,
  label,
  tag,
  value,
  delta,
  note,
  spark,
  loading,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  tag: string;
  value: string;
  delta?: number | null;
  note?: string;
  spark?: { kind: "area" | "bars"; values: number[] };
  loading?: boolean;
}) {
  return (
    <Panel className="p-3 sm:p-4">
      <div className="flex min-w-0 items-center gap-2">
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Icon className="h-3.5 w-3.5" />
        </span>
        <span className="truncate text-sm text-muted-foreground">{label}</span>
        <span className="ml-auto text-[10.5px] font-medium uppercase tracking-wide text-meta">
          {tag}
        </span>
      </div>
      {loading ? (
        <>
          <div className="mt-3 h-7 w-20 animate-pulse rounded bg-surface-2" />
          <div className="mt-2 h-3.5 w-28 animate-pulse rounded bg-surface-2" />
          <div className="mt-3 h-9 animate-pulse rounded bg-surface-2/60" />
        </>
      ) : (
        <>
          <div className="mt-2.5 text-[22px] font-semibold sm:text-[26px] leading-none tracking-tight tabular-nums text-foreground">
            {value}
          </div>
          <div className="mt-2 flex h-5 items-center gap-1.5 text-xs text-meta">
            {delta !== undefined && (
              <>
                <DeltaPill value={delta} />
                vs previous
              </>
            )}
            {note && <span>{note}</span>}
          </div>
          <div className="mt-2.5 h-9">
            {spark &&
              (spark.kind === "bars" ? (
                <SparkBars values={spark.values} label={label} />
              ) : (
                <SparkArea values={spark.values} label={label} />
              ))}
          </div>
        </>
      )}
    </Panel>
  );
}

function DeltaPill({ value }: { value: number | null }) {
  if (value === null) {
    return (
      <span
        className="rounded bg-success/10 px-1.5 py-px text-[11px] font-medium text-success"
        title="Nothing in the previous period"
      >
        New
      </span>
    );
  }
  const flat = Math.abs(value) < 0.5;
  const Icon = value > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded px-1.5 py-px text-[11px] font-medium tabular-nums",
        flat
          ? "bg-surface-2 text-meta"
          : value > 0
            ? "bg-success/10 text-success"
            : "bg-danger/10 text-danger",
      )}
      title="Compared with the previous period"
    >
      {!flat && <Icon className="h-3 w-3" aria-hidden />}
      {flat ? "0%" : `${Math.abs(value).toFixed(1)}%`}
      <span className="sr-only">{flat ? "unchanged" : value > 0 ? "up" : "down"}</span>
    </span>
  );
}

function DeltaText({ value }: { value: number | null }) {
  if (value === null) return <span className="text-success">new</span>;
  if (Math.abs(value) < 0.5) return <span className="text-meta">0%</span>;
  return (
    <span className={value > 0 ? "text-success" : "text-danger"}>
      {value > 0 ? "+" : "−"}
      {Math.abs(value).toFixed(1)}%
    </span>
  );
}

/** Tracks an element's width, for charts drawn in real pixels. */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** A smooth path through the points that never overshoots them (monotone
 *  cubic), so a day with no deployments never dips below zero. */
function smoothPath(pts: Array<[number, number]>): string {
  const n = pts.length;
  if (n === 0) return "";
  if (n === 1) return `M${pts[0][0]},${pts[0][1]}`;
  const dx = (i: number) => pts[i + 1][0] - pts[i][0];
  const slope = (i: number) => (pts[i + 1][1] - pts[i][1]) / (dx(i) || 1);
  const m: number[] = [];
  for (let i = 0; i < n; i++) {
    if (i === 0) m.push(slope(0));
    else if (i === n - 1) m.push(slope(n - 2));
    else {
      const a = slope(i - 1);
      const b = slope(i);
      m.push(
        a * b <= 0
          ? 0
          : (3 * (dx(i - 1) + dx(i))) / ((2 * dx(i) + dx(i - 1)) / a + (dx(i) + 2 * dx(i - 1)) / b),
      );
    }
  }
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx(i) / 3;
    d += `C${(pts[i][0] + h).toFixed(1)},${(pts[i][1] + m[i] * h).toFixed(1)} ${(pts[i + 1][0] - h).toFixed(1)},${(pts[i + 1][1] - m[i + 1] * h).toFixed(1)} ${pts[i + 1][0].toFixed(1)},${pts[i + 1][1].toFixed(1)}`;
  }
  return d;
}

function SparkArea({ values, label }: { values: number[]; label: string }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const h = 36;
  const min = Math.min(...values);
  const max = Math.max(min + 1, ...values);
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const pts = values.map((v, i) => [
    i * step,
    h - 2 - ((v - min) / (max - min)) * (h - 6),
  ]) as Array<[number, number]>;
  const line = smoothPath(pts);
  const id = `spark${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <div ref={ref} className="h-full w-full">
      {w > 0 && (
        <svg
          width={w}
          height={h}
          className="block text-primary"
          role="img"
          aria-label={`${label} per day`}
        >
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity={0.22} />
              <stop offset="1" stopColor="currentColor" stopOpacity={0} />
            </linearGradient>
          </defs>
          <path d={`${line}L${w},${h}L0,${h}Z`} fill={`url(#${id})`} />
          <path
            d={line}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinejoin="round"
          />
        </svg>
      )}
    </div>
  );
}

function SparkBars({ values, label }: { values: number[]; label: string }) {
  const max = Math.max(1, ...values);
  return (
    <div className="flex h-full items-end gap-[2px]" role="img" aria-label={`${label} per day`}>
      {values.map((v, i) => (
        <span
          key={i}
          className={cn("min-w-0 flex-1 rounded-t-[2px]", v ? "bg-primary" : "bg-surface-2")}
          style={{ height: v ? `${Math.max(12, (v / max) * 100)}%` : 2 }}
        />
      ))}
    </div>
  );
}

const AXIS_W = 32;

/** Deployments per day as a smooth area, with the previous period as a dashed
 *  line, a crosshair and a readout for the hovered (or keyboard-picked) day. */
function TrendChart({
  firstDay,
  values,
  previous,
}: {
  firstDay: number;
  values: number[];
  previous?: number[];
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = values.length;
  const rawMax = Math.max(1, ...values, ...(previous ?? []));
  const step = rawMax <= 4 ? 1 : Math.ceil(rawMax / 4);
  const max = step * Math.ceil(rawMax / step);
  const ticks = Array.from({ length: max / step + 1 }, (_, i) => i * step);
  const plotW = Math.max(0, width - AXIS_W);
  const PLOT_H = width < 520 ? 170 : 220;
  const top = 8;
  const x = (i: number) => AXIS_W + (n > 1 ? (i / (n - 1)) * plotW : plotW / 2);
  const y = (v: number) => top + (1 - v / max) * (PLOT_H - top);
  const line = smoothPath(values.map((v, i) => [x(i), y(v)]));
  const prevLine = previous ? smoothPath(previous.map((v, i) => [x(i), y(v)])) : "";
  // As many date labels as fit (about 56px each), plus the last day when it
  // has room of its own.
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 56))));
  const dayW = n > 1 ? plotW / (n - 1) : plotW;
  const showLast = (n - 1) % labelEvery !== 0 && ((n - 1) % labelEvery) * dayW >= 52;
  const total = values.reduce((a, b) => a + b, 0);

  const pick = (clientX: number, el: Element) => {
    const r = el.getBoundingClientRect();
    const i = Math.round(((clientX - r.left - AXIS_W) / Math.max(1, plotW)) * (n - 1));
    setHover(Math.min(n - 1, Math.max(0, i)));
  };

  return (
    <div ref={ref} className="relative w-full">
      {width > 0 && (
        <svg
          width={width}
          height={PLOT_H + 22}
          className="block touch-pan-y focus:outline-none"
          role="img"
          aria-label={`Deployments per day, ${total} in total`}
          tabIndex={0}
          onMouseMove={(e) => pick(e.clientX, e.currentTarget)}
          onMouseLeave={() => setHover(null)}
          onTouchStart={(e) => pick(e.touches[0].clientX, e.currentTarget)}
          onTouchMove={(e) => pick(e.touches[0].clientX, e.currentTarget)}
          onBlur={() => setHover(null)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") setHover((h) => Math.min(n - 1, (h ?? -1) + 1));
            else if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? n) - 1));
            else return;
            e.preventDefault();
          }}
        >
          <defs>
            <linearGradient id="trend-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="var(--primary)" stopOpacity={0.24} />
              <stop offset="1" stopColor="var(--primary)" stopOpacity={0} />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={AXIS_W}
                x2={width}
                y1={y(t)}
                y2={y(t)}
                stroke="var(--border)"
                strokeDasharray={t === 0 ? undefined : "2 4"}
              />
              <text
                x={AXIS_W - 8}
                y={y(t)}
                dy="0.32em"
                textAnchor="end"
                className="fill-meta text-[10.5px] tabular-nums"
              >
                {t}
              </text>
            </g>
          ))}
          {values.map((_, i) =>
            i % labelEvery === 0 || (i === n - 1 && showLast) ? (
              <text
                key={i}
                x={x(i)}
                y={PLOT_H + 16}
                textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}
                className="fill-meta text-[10.5px]"
              >
                {fmtDay(firstDay + i * DAY)}
              </text>
            ) : null,
          )}
          {prevLine && (
            <path
              d={prevLine}
              fill="none"
              stroke="var(--meta)"
              strokeWidth={1.5}
              strokeDasharray="4 4"
            />
          )}
          <path d={`${line}L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill="url(#trend-fill)" />
          <path
            d={line}
            fill="none"
            stroke="var(--primary)"
            strokeWidth={2}
            strokeLinejoin="round"
          />
          {hover !== null && (
            <g>
              <line
                x1={x(hover)}
                x2={x(hover)}
                y1={top}
                y2={y(0)}
                stroke="var(--muted-foreground)"
                strokeOpacity={0.4}
              />
              {previous && (
                <circle
                  cx={x(hover)}
                  cy={y(previous[hover])}
                  r={3.5}
                  fill="var(--surface)"
                  stroke="var(--meta)"
                  strokeWidth={1.5}
                />
              )}
              <circle
                cx={x(hover)}
                cy={y(values[hover])}
                r={4.5}
                fill="var(--primary)"
                stroke="var(--surface)"
                strokeWidth={2}
              />
            </g>
          )}
        </svg>
      )}
      {hover !== null && (
        <div
          className="pointer-events-none absolute top-1 z-10 min-w-[150px] rounded-md border border-border bg-popover px-3 py-2 text-xs shadow-lg"
          style={x(hover) > width / 2 ? { right: width - x(hover) + 12 } : { left: x(hover) + 12 }}
        >
          <div className="font-medium text-foreground">{fmtDay(firstDay + hover * DAY)}</div>
          <div className="mt-1 flex items-center justify-between gap-4 text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3 rounded bg-primary" /> Deployments
            </span>
            <span className="tabular-nums text-foreground">{values[hover]}</span>
          </div>
          {previous && (
            <div className="mt-1 flex items-center justify-between gap-4 text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 border-t-2 border-dashed border-meta" /> Previous
              </span>
              <span className="tabular-nums text-foreground">{previous[hover]}</span>
            </div>
          )}
        </div>
      )}
      {total === 0 && (
        <p className="pointer-events-none absolute inset-x-0 top-[38%] text-center text-xs text-meta">
          No deployments in this period.
        </p>
      )}
    </div>
  );
}

/** Share of deployments per template: a ring with the total in the middle. */
function Donut({
  parts,
  total,
}: {
  parts: Array<{ key: string; label: string; n: number; color: string }>;
  total: number;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const size = 148;
  const r = 60;
  const stroke = 16;
  const c = 2 * Math.PI * r;
  const sum = Math.max(
    1,
    parts.reduce((s, p) => s + p.n, 0),
  );
  const gap = parts.length > 1 ? 2 : 0;
  let offset = 0;
  const active = parts.find((p) => p.key === hover);
  return (
    <div className="relative mx-auto" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        aria-hidden
      >
        {parts.map((p) => {
          const len = (p.n / sum) * c;
          const el = (
            <circle
              key={p.key}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={p.color}
              strokeWidth={hover === p.key ? stroke + 3 : stroke}
              strokeDasharray={`${Math.max(0.5, len - gap)} ${c}`}
              strokeDashoffset={-offset}
              onMouseEnter={() => setHover(p.key)}
              onMouseLeave={() => setHover(null)}
              className="cursor-default transition-[stroke-width]"
            />
          );
          offset += len;
          return el;
        })}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-xl font-semibold tabular-nums text-foreground">
          {(active ? active.n : total).toLocaleString()}
        </span>
        <span className="max-w-[90px] truncate text-[10.5px] text-meta">
          {active ? active.label : "Total"}
        </span>
      </div>
    </div>
  );
}

function DeploymentsTable({
  rows,
  periodStart,
  range,
  me,
  loading,
  failed,
  explorerNet,
  className,
}: {
  rows: Deployment[];
  periodStart: number;
  range: number;
  me?: string;
  loading: boolean;
  failed: boolean;
  explorerNet: number;
  className?: string;
}) {
  type View = "all" | "period" | "mine";
  const [view, setView] = useState<View>("all");
  const [query, setQuery] = useState("");
  const [desc, setDesc] = useState(true);
  const [page, setPage] = useState(0);
  const mine = (d: Deployment) => !!me && d.deployer.toLowerCase() === me.toLowerCase();
  const counts = {
    all: rows.length,
    period: rows.filter((d) => d.timestamp >= periodStart).length,
    mine: me ? rows.filter(mine).length : 0,
  };
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((d) =>
        view === "period" ? d.timestamp >= periodStart : view === "mine" ? mine(d) : true,
      )
      .filter(
        (d) =>
          !q ||
          d.projectName.toLowerCase().includes(q) ||
          templateName(d.templateId, d.chainId).toLowerCase().includes(q) ||
          d.contractAddress.toLowerCase().includes(q) ||
          d.deployer.toLowerCase().includes(q),
      )
      .sort((a, b) => (desc ? b.timestamp - a.timestamp : a.timestamp - b.timestamp));
    // `mine` reads `me`, which is listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, view, query, desc, periodStart, me]);
  useEffect(() => setPage(0), [view, query, rows.length]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const shown = filtered.slice(page * PAGE, page * PAGE + PAGE);

  const exportCsv = () => {
    // A leading = + - @ would make a spreadsheet run the cell as a formula.
    const cell = (v: string) => `"${(/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
    const lines = [
      ["Project", "Template", "Network", "Builder", "Contract", "Transaction", "Time (UTC)"],
      ...filtered.map((d) => [
        d.projectName || "Untitled",
        templateName(d.templateId, d.chainId),
        netLabel(d.chainId),
        d.deployer,
        d.contractAddress,
        d.txHash,
        d.timestamp ? new Date(d.timestamp * 1000).toISOString() : "",
      ]),
    ].map((r) => r.map(cell).join(","));
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "devstation-deployments.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const chips: Array<[View, string]> = [
    ["all", "All"],
    ["period", `Last ${range} days`],
    ...(me ? ([["mine", "Mine"]] as Array<[View, string]>) : []),
  ];

  return (
    <Panel className={className}>
      <div className="flex flex-wrap items-center gap-2 px-4 pt-4">
        <h2 className="text-sm text-muted-foreground">
          Deployments{" "}
          {!loading && !failed && (
            <span className="text-xs text-meta">{filtered.length.toLocaleString()} results</span>
          )}
        </h2>
        <div className="ml-auto flex w-full items-center gap-2 sm:w-auto">
          <label className="relative min-w-0 flex-1 sm:w-56 sm:flex-none">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-meta" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search deployments"
              aria-label="Search deployments"
              className="h-8 w-full rounded-md border border-border bg-background pl-8 pr-2 text-xs text-foreground placeholder:text-meta focus:border-primary/60 focus:outline-none"
            />
          </label>
          <button
            onClick={exportCsv}
            disabled={filtered.length === 0}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-surface-2 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" /> Export
          </button>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5 px-4 pb-3 pt-3">
        {chips.map(([v, text]) => (
          <button
            key={v}
            onClick={() => setView(v)}
            aria-pressed={view === v}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition",
              view === v
                ? "border-border bg-surface-2 text-foreground"
                : "border-border/70 text-muted-foreground hover:text-foreground",
            )}
          >
            {text}
            <span className="tabular-nums text-meta">{counts[v].toLocaleString()}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <div className="px-4 pb-4">
          <ListSkeleton />
        </div>
      ) : failed ? (
        <Unavailable />
      ) : shown.length === 0 ? (
        <Quiet>{query ? "Nothing matches that search." : "No deployments to show."}</Quiet>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-y border-border bg-surface-2/40 text-left text-xs text-meta">
                <th className="px-4 py-2 font-medium">Project</th>
                <th className="px-3 py-2 font-medium">Template</th>
                <th className="px-3 py-2 font-medium">Network</th>
                <th className="px-3 py-2 font-medium">Builder</th>
                <th className="px-4 py-2 text-right font-medium">
                  <button
                    onClick={() => setDesc((d) => !d)}
                    className="inline-flex items-center gap-1 hover:text-foreground"
                    aria-label={desc ? "Sort oldest first" : "Sort newest first"}
                  >
                    Deployed <ChevronsUpDown className="h-3 w-3" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {shown.map((d) => (
                <tr
                  key={`${d.chainId}:${d.txHash}`}
                  className="transition-colors hover:bg-surface-2/40"
                >
                  <td className="max-w-[240px] px-4 py-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold text-white"
                        style={{ background: netColor(d.chainId) }}
                        aria-hidden
                      >
                        {(d.projectName || "U").slice(0, 2).toUpperCase()}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-foreground">
                          {d.projectName || "Untitled"}
                        </span>
                        <Link
                          to="/explorer/$network/address/$hash"
                          params={{ network: slugForChainId(d.chainId), hash: d.contractAddress }}
                          className="font-mono text-[11px] text-meta hover:text-primary"
                          title={d.contractAddress}
                        >
                          {shortAddr(d.contractAddress)}
                        </Link>
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <span className="inline-block max-w-[170px] truncate rounded border border-border px-1.5 py-0.5 text-xs text-foreground">
                      {templateName(d.templateId, d.chainId)}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ background: netColor(d.chainId) }}
                      />
                      {netLabel(d.chainId)}
                    </span>
                  </td>
                  <td className="max-w-[170px] px-3 py-2 text-muted-foreground">
                    <BuilderName address={d.deployer} className="truncate hover:text-primary" />
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right text-xs tabular-nums text-meta">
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

      <div className="mt-auto flex items-center justify-between gap-3 border-t border-border px-4 py-2.5 text-xs text-meta">
        <span className="tabular-nums">
          {filtered.length === 0
            ? "0 results"
            : `${page * PAGE + 1}–${Math.min(filtered.length, (page + 1) * PAGE)} of ${filtered.length.toLocaleString()}`}
        </span>
        <div className="flex items-center gap-1.5">
          <Link
            to="/explorer/$network"
            params={{ network: slugForChainId(explorerNet) }}
            className="mr-2 font-medium text-primary hover:underline"
          >
            Explorer
          </Link>
          <button
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={page === 0}
            aria-label="Previous page"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setPage((p) => Math.min(pages - 1, p + 1))}
            disabled={page >= pages - 1}
            aria-label="Next page"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground disabled:opacity-40"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
          <span className="ml-1 tabular-nums">
            Page {page + 1} of {pages}
          </span>
        </div>
      </div>
    </Panel>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-2.5">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="h-7 animate-pulse rounded bg-surface-2/70" />
      ))}
    </div>
  );
}

function Quiet({ children }: { children: React.ReactNode }) {
  return <p className="px-4 py-8 text-center text-sm text-meta">{children}</p>;
}

function Unavailable() {
  return (
    <p className="px-4 py-8 text-center text-sm text-meta">
      Couldn't read deployments just now. They refresh every minute.
    </p>
  );
}
