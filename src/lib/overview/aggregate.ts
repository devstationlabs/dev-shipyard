// The Overview page's figures, worked out from the registries' deployment rows.
//
// The server runs this once a minute per range and network (see
// lib/api/overview.functions.ts) and sends the browser the per-day series,
// the totals, the template and builder breakdowns and one page of the table,
// instead of every deployment ever recorded for the browser to count itself.
// Pure, so the numbers can be tested.

import { TEMPLATES, templateLabel } from "@/lib/data/templates";

export const DAY = 86_400;
export const OVERVIEW_RANGES = [7, 30, 90, 180] as const;
export type OverviewRange = (typeof OVERVIEW_RANGES)[number];
/** "all", or one network's chain id. */
export type OverviewNet = "all" | number;

/** Templates shown by name before the rest fold into "Other". */
export const TOP_TEMPLATES = 5;
export const TOP_BUILDERS = 7;
export const TABLE_PAGE = 7;

export interface FeedRow {
  chainId: number;
  contractAddress: string;
  templateId: string;
  projectName: string;
  deployer: string;
  txHash: string;
  /** Epoch seconds. */
  timestamp: number;
}

export interface DayBucket {
  /** Deployments that day. */
  n: number;
  /** Distinct builders who deployed that day. */
  builders: number;
  /** Builders whose first deployment ever was that day. */
  fresh: number;
}

export interface TemplateSlice {
  /** The template id, or "other" for the folded remainder. */
  key: string;
  label: string;
  /** Deployments this period. */
  n: number;
  /** Deployments in the period before. */
  before: number;
}

export interface OverviewAggregate {
  range: OverviewRange;
  net: OverviewNet;
  /** UTC midnight of the period's first day, epoch seconds. */
  firstDay: number;
  days: DayBucket[];
  prevDays: DayBucket[];
  current: number;
  previous: number;
  buildersNow: number;
  buildersPrev: number;
  newNow: number;
  newPrev: number;
  /** Every deployment on the selected network(s), all time. */
  total: number;
  /** Every deployment on every network, all time. */
  totalAllNetworks: number;
  templates: TemplateSlice[];
  /** [builder address (lowercase), deployments this period], most first. */
  topBuilders: Array<[string, number]>;
}

export function templateName(id: string, chainId: number): string {
  if (!id || id === "custom") return "Custom contract";
  const t = TEMPLATES.find((x) => x.id === id);
  return t ? templateLabel(t, chainId) : id;
}

/** UTC midnight of the first day of a `range`-day period ending today. */
export function periodStart(now: number, range: number): number {
  return Math.floor((now - (range - 1) * DAY) / DAY) * DAY;
}

export function scopeRows<T extends { chainId: number }>(rows: T[], net: OverviewNet): T[] {
  return net === "all" ? rows : rows.filter((d) => d.chainId === net);
}

export function aggregateOverview(
  rows: FeedRow[],
  opts: { range: OverviewRange; net: OverviewNet; now: number },
): OverviewAggregate {
  const { range, net, now } = opts;
  const scoped = scopeRows(rows, net);
  const firstDay = periodStart(now, range);
  const prevFirstDay = firstDay - range * DAY;
  const slot = (t: number, start: number) => {
    const i = Math.floor((t - start) / DAY);
    return i >= 0 && i < range ? i : -1;
  };

  const bucket = () =>
    Array.from({ length: range }, () => ({ n: 0, builders: new Set<string>(), fresh: 0 }));
  const cur = bucket();
  const prev = bucket();
  const firstSeen = new Map<string, number>();
  const nowBuilders = new Set<string>();
  const prevBuilders = new Set<string>();
  const tplNow = new Map<string, { chainId: number; n: number }>();
  const tplPrev = new Map<string, number>();
  const builderCounts = new Map<string, number>();
  let current = 0;
  let previous = 0;

  for (const d of scoped) {
    const who = d.deployer.toLowerCase();
    const seen = firstSeen.get(who);
    if (seen === undefined || d.timestamp < seen) firstSeen.set(who, d.timestamp);
    const tpl = d.templateId || "custom";
    const i = slot(d.timestamp, firstDay);
    if (i >= 0) {
      current++;
      cur[i].n++;
      cur[i].builders.add(who);
      nowBuilders.add(who);
      builderCounts.set(who, (builderCounts.get(who) ?? 0) + 1);
      const e = tplNow.get(tpl) ?? { chainId: d.chainId, n: 0 };
      e.n++;
      tplNow.set(tpl, e);
      continue;
    }
    const j = slot(d.timestamp, prevFirstDay);
    if (j >= 0) {
      previous++;
      prev[j].n++;
      prev[j].builders.add(who);
      prevBuilders.add(who);
      tplPrev.set(tpl, (tplPrev.get(tpl) ?? 0) + 1);
    }
  }

  let newNow = 0;
  let newPrev = 0;
  for (const t of firstSeen.values()) {
    const i = slot(t, firstDay);
    if (i >= 0) {
      cur[i].fresh++;
      newNow++;
      continue;
    }
    const j = slot(t, prevFirstDay);
    if (j >= 0) {
      prev[j].fresh++;
      newPrev++;
    }
  }

  const ranked = [...tplNow.entries()]
    .map(([id, e]) => ({ id, ...e }))
    .sort((a, b) => b.n - a.n || a.id.localeCompare(b.id));
  const templates: TemplateSlice[] = ranked.slice(0, TOP_TEMPLATES).map((t) => ({
    key: t.id,
    label: templateName(t.id, t.chainId),
    n: t.n,
    before: tplPrev.get(t.id) ?? 0,
  }));
  const rest = ranked.slice(TOP_TEMPLATES);
  if (rest.length) {
    templates.push({
      key: "other",
      label: `Other (${rest.length})`,
      n: rest.reduce((s, t) => s + t.n, 0),
      before: rest.reduce((s, t) => s + (tplPrev.get(t.id) ?? 0), 0),
    });
  }

  const flat = (b: ReturnType<typeof bucket>): DayBucket[] =>
    b.map((d) => ({ n: d.n, builders: d.builders.size, fresh: d.fresh }));

  return {
    range,
    net,
    firstDay,
    days: flat(cur),
    prevDays: flat(prev),
    current,
    previous,
    buildersNow: nowBuilders.size,
    buildersPrev: prevBuilders.size,
    newNow,
    newPrev,
    total: scoped.length,
    totalAllNetworks: rows.length,
    templates,
    topBuilders: [...builderCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, TOP_BUILDERS),
  };
}

export type TableView = "all" | "period" | "mine";

export interface TableQuery {
  view: TableView;
  query: string;
  /** Newest first. */
  desc: boolean;
  page: number;
  /** The connected wallet, for "Mine". */
  me?: string;
  /** Every matching row (for the CSV export) instead of one page. */
  all?: boolean;
}

export interface TablePage {
  rows: FeedRow[];
  /** Rows matching the view and search. */
  total: number;
  page: number;
  pages: number;
  counts: Record<TableView, number>;
}

export function overviewTable(
  rows: FeedRow[],
  opts: { range: OverviewRange; net: OverviewNet; now: number },
  q: TableQuery,
): TablePage {
  const scoped = scopeRows(rows, opts.net);
  const start = periodStart(opts.now, opts.range);
  const me = q.me?.toLowerCase();
  const mine = (d: FeedRow) => !!me && d.deployer.toLowerCase() === me;
  const inPeriod = (d: FeedRow) => d.timestamp >= start;
  const text = q.query.trim().toLowerCase();
  const matches = (d: FeedRow) =>
    !text ||
    d.projectName.toLowerCase().includes(text) ||
    templateName(d.templateId, d.chainId).toLowerCase().includes(text) ||
    d.contractAddress.toLowerCase().includes(text) ||
    d.deployer.toLowerCase().includes(text);

  const filtered = scoped
    .filter((d) => (q.view === "period" ? inPeriod(d) : q.view === "mine" ? mine(d) : true))
    .filter(matches)
    .sort((a, b) => (q.desc ? b.timestamp - a.timestamp : a.timestamp - b.timestamp));
  const pages = Math.max(1, Math.ceil(filtered.length / TABLE_PAGE));
  const page = Math.min(Math.max(0, Math.floor(q.page)), pages - 1);
  return {
    rows: q.all ? filtered : filtered.slice(page * TABLE_PAGE, (page + 1) * TABLE_PAGE),
    total: filtered.length,
    page: q.all ? 0 : page,
    pages,
    counts: {
      all: scoped.length,
      period: scoped.filter(inPeriod).length,
      mine: me ? scoped.filter(mine).length : 0,
    },
  };
}
