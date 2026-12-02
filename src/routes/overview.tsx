import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useAccount } from "wagmi";
import { formatDistanceToNow } from "date-fns";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Boxes,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Download,
  Rocket,
  Search,
  UserPlus,
  Users,
} from "lucide-react";
import { BuilderName } from "@/components/builder/BuilderName";
import {
  DEFAULT_GAS_GWEI,
  SUPPORTED_CHAINS,
  chainConfig,
  qieMainnet,
  qieTestnet,
} from "@/lib/chains";
import { formatGas } from "@/lib/format-gas";
import { useCombinedDeployStats } from "@/hooks/useProjectRegistry";
import { getNetworkStatus } from "@/lib/api/chain.functions";
import { getOverview, getOverviewTable, type OverviewGap } from "@/lib/api/overview.functions";
import {
  DAY,
  TABLE_PAGE as PAGE,
  periodStart,
  templateName,
  type FeedRow,
  type OverviewRange,
  type TableView,
} from "@/lib/overview/aggregate";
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

type Range = OverviewRange;
type NetFilter = "all" | number;

const NET_LABEL: Record<number, string> = {
  [qieMainnet.id]: "Mainnet",
  [qieTestnet.id]: "Testnet",
};
const netColor = (id: number) => (NET_LABEL[id] ? `var(--series-${id})` : "var(--primary)");
const netLabel = (id: number) => NET_LABEL[id] ?? chainConfig(id).name;
/** Categorical slots in fixed order; anything past the fifth folds into Other. */
const CAT = ["var(--cat-1)", "var(--cat-2)", "var(--cat-3)", "var(--cat-4)", "var(--cat-5)"];

/** What a network's missing rows mean, for the "partial data" note. */
function gapText({ chainId, gap }: OverviewGap): string {
  const name = `QIE ${netLabel(chainId)}`;
  if (gap === "capped")
    return `${name}: the explorer returns only the newest 5,000 registry transactions, so older deployments are not counted.`;
  if (gap === "indexing")
    return `${name}: still reading the registry's history from the chain, so older deployments are not counted yet.`;
  return `${name}: deployments could not be read just now and are not counted.`;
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
  // The figures come worked out from the server (cached a minute per range
  // and network), not as every deployment for this page to count.
  const overview = useQuery({
    queryKey: ["overview", range, net],
    queryFn: () => getOverview({ data: { range, net } }),
    placeholderData: keepPreviousData,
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
  // While a new range or network loads, the last answer stays on screen, so
  // every label below reads the answer's own range, never the control's.
  const agg = overview.data;
  const shownRange = agg?.range ?? range;
  const firstDay = agg?.firstDay ?? periodStart(Math.floor(Date.now() / 1000), range);
  const days = useMemo(() => agg?.days ?? [], [agg?.days]);
  const prevDays = agg?.prevDays ?? [];
  const current = agg?.current ?? 0;
  const previous = agg?.previous ?? 0;
  const buildersNow = agg?.buildersNow ?? 0;
  const buildersPrev = agg?.buildersPrev ?? 0;
  const newNow = agg?.newNow ?? 0;
  const newPrev = agg?.newPrev ?? 0;

  const totalAllTime = !agg
    ? null
    : agg.net === "all" && stats.onChain && !stats.error && stats.totalDeployments !== null
      ? Math.max(stats.totalDeployments, agg.totalAllNetworks)
      : agg.total;
  const cumulative = useMemo(() => {
    if (totalAllTime === null) return [];
    let running = totalAllTime - current;
    return days.map((d) => (running += d.n));
  }, [days, totalAllTime, current]);

  const templates = useMemo(
    () =>
      (agg?.templates ?? []).map((t, i) => ({
        ...t,
        color: t.key === "other" ? "var(--cat-other)" : CAT[i],
      })),
    [agg?.templates],
  );
  const topBuilders = agg?.topBuilders ?? [];
  const gaps = agg?.gaps ?? [];

  const loading = overview.isPending;
  const failed = overview.isError && !agg;
  const tag = `${shownRange}D`;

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
            ["180", "180D"],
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

      {gaps.length > 0 && (
        <div
          role="status"
          className="mt-3 flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning"
        >
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
          <div>
            <span className="font-medium">Partial data.</span>{" "}
            {gaps.map((g) => gapText(g)).join(" ")}
          </div>
        </div>
      )}

      {/* KPI row */}
      <div className="mt-4 grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
        <Kpi
          icon={Rocket}
          label="Deployments"
          tag={tag}
          loading={loading}
          value={failed ? "—" : current.toLocaleString()}
          delta={failed ? undefined : change(current, previous)}
          spark={failed ? undefined : { kind: "area", values: days.map((d) => d.n) }}
        />
        <Kpi
          icon={Users}
          label="Active builders"
          tag={tag}
          loading={loading}
          value={failed ? "—" : buildersNow.toLocaleString()}
          delta={failed ? undefined : change(buildersNow, buildersPrev)}
          spark={failed ? undefined : { kind: "area", values: days.map((d) => d.builders) }}
        />
        <Kpi
          icon={UserPlus}
          label="New builders"
          tag={tag}
          loading={loading}
          value={failed ? "—" : newNow.toLocaleString()}
          delta={failed ? undefined : change(newNow, newPrev)}
          spark={failed ? undefined : { kind: "bars", values: days.map((d) => d.fresh) }}
        />
        <Kpi
          icon={Boxes}
          label="Contracts"
          tag="All time"
          loading={loading || (net === "all" && stats.loading)}
          value={totalAllTime === null ? "—" : totalAllTime.toLocaleString()}
          note={totalAllTime === null ? undefined : `+${current.toLocaleString()} this period`}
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
                    {failed ? "—" : current.toLocaleString()}
                  </span>
                  {!failed && <DeltaPill value={change(current, previous)} />}
                  <span className="text-xs text-meta">last {shownRange} days</span>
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
                values={days.map((d) => d.n)}
                previous={compare ? prevDays.map((d) => d.n) : undefined}
              />
            )}
          </div>
        </Panel>

        <Panel>
          <div className="flex items-start justify-between gap-3 px-4 pt-4">
            <h2 className="text-sm text-muted-foreground">Deployments by template</h2>
            <span className="text-xs text-meta">Last {shownRange} days</span>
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
                <Donut parts={templates} total={current} />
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
                          {((t.n / Math.max(1, current)) * 100).toFixed(1)}%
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
          range={range}
          net={net}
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
  range,
  net,
  me,
  loading,
  failed,
  explorerNet,
  className,
}: {
  range: Range;
  net: NetFilter;
  me?: string;
  loading: boolean;
  failed: boolean;
  explorerNet: number;
  className?: string;
}) {
  type View = TableView;
  const [view, setView] = useState<View>("all");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [desc, setDesc] = useState(true);
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  // Search on the server once typing pauses, not on every key.
  useEffect(() => {
    const t = setTimeout(() => setSearch(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);
  useEffect(() => setPage(0), [view, search, range, net]);
  const params = {
    range,
    net,
    view: view === "mine" && !me ? ("all" as const) : view,
    query: search,
    desc,
    page,
    ...(me ? { me } : {}),
  };
  const table = useQuery({
    queryKey: ["overview-table", params],
    queryFn: () => getOverviewTable({ data: params }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  const shown: FeedRow[] = table.data?.rows ?? [];
  const total = table.data?.total ?? 0;
  const pages = table.data?.pages ?? 1;
  const shownPage = table.data?.page ?? 0;
  const counts = table.data?.counts ?? { all: 0, period: 0, mine: 0 };
  const busy = loading || table.isPending;
  const broken = failed || (table.isError && !table.data);

  // The export asks the server for every matching row, not just this page.
  const exportCsv = async () => {
    setExporting(true);
    try {
      const all = await getOverviewTable({ data: { ...params, page: 0, all: true } });
      // A leading = + - @ would make a spreadsheet run the cell as a formula.
      const cell = (v: string) => `"${(/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
      const lines = [
        ["Project", "Template", "Network", "Builder", "Contract", "Transaction", "Time (UTC)"],
        ...all.rows.map((d) => [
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
    } catch {
      toast.error("Couldn't export the deployments just now. Try again in a moment.");
    } finally {
      setExporting(false);
    }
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
          {!busy && !broken && (
            <span className="text-xs text-meta">{total.toLocaleString()} results</span>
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
            onClick={() => void exportCsv()}
            disabled={total === 0 || exporting}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 text-xs font-medium text-foreground hover:bg-surface-2 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" /> {exporting ? "Exporting" : "Export"}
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

      {busy ? (
        <div className="px-4 pb-4">
          <ListSkeleton />
        </div>
      ) : broken ? (
        <Unavailable />
      ) : shown.length === 0 ? (
        <Quiet>{search ? "Nothing matches that search." : "No deployments to show."}</Quiet>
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
          {total === 0
            ? "0 results"
            : `${shownPage * PAGE + 1}–${Math.min(total, (shownPage + 1) * PAGE)} of ${total.toLocaleString()}`}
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
            onClick={() => setPage(Math.max(0, shownPage - 1))}
            disabled={shownPage === 0}
            aria-label="Previous page"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setPage(Math.min(pages - 1, shownPage + 1))}
            disabled={shownPage >= pages - 1}
            aria-label="Next page"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground disabled:opacity-40"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
          <span className="ml-1 tabular-nums">
            Page {shownPage + 1} of {pages}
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
