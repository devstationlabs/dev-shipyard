import { describe, expect, it } from "bun:test";
import {
  aggregateOverview,
  DAY,
  overviewTable,
  periodStart,
  TABLE_PAGE,
  type FeedRow,
} from "./aggregate";

// Noon UTC on a fixed day, so "today" is unambiguous.
const NOW = 1_780_000_000 - (1_780_000_000 % DAY) + DAY / 2;
const TODAY = NOW - (NOW % DAY);

let n = 0;
function row(patch: Partial<FeedRow> & { daysAgo: number }): FeedRow {
  const { daysAgo, ...rest } = patch;
  n++;
  return {
    chainId: 1990,
    contractAddress: `0x${n.toString(16).padStart(40, "0")}`,
    templateId: "erc20",
    projectName: `Project ${n}`,
    deployer: "0xAAAA000000000000000000000000000000000001",
    txHash: `0x${n.toString(16).padStart(64, "0")}`,
    timestamp: TODAY - daysAgo * DAY + 60,
    ...rest,
  };
}

const A = "0xAAAA000000000000000000000000000000000001";
const B = "0xbbbb000000000000000000000000000000000002";
const C = "0xcccc000000000000000000000000000000000003";

describe("overview aggregation", () => {
  it("puts each deployment in its day, for this period and the one before", () => {
    const rows = [
      row({ daysAgo: 0 }),
      row({ daysAgo: 0, deployer: B }),
      row({ daysAgo: 6, deployer: C }),
      row({ daysAgo: 7 }), // previous period's last day
      row({ daysAgo: 13, deployer: B }), // previous period's first day
      row({ daysAgo: 14 }), // outside both
    ];
    const agg = aggregateOverview(rows, { range: 7, net: "all", now: NOW });
    expect(agg.firstDay).toBe(periodStart(NOW, 7));
    expect(agg.firstDay).toBe(TODAY - 6 * DAY);
    expect(agg.days).toHaveLength(7);
    expect(agg.days[6]).toEqual({ n: 2, builders: 2, fresh: 0 });
    expect(agg.days[0]).toEqual({ n: 1, builders: 1, fresh: 1 });
    expect(agg.prevDays[6].n).toBe(1);
    expect(agg.prevDays[0].n).toBe(1);
    expect(agg.current).toBe(3);
    expect(agg.previous).toBe(2);
    expect(agg.buildersNow).toBe(3);
    expect(agg.buildersPrev).toBe(2);
    // A first deployed 14 days ago and B 13 days ago (previous period);
    // only C is new this period.
    expect(agg.newNow).toBe(1);
    expect(agg.newPrev).toBe(1);
    expect(agg.total).toBe(6);
    expect(agg.totalAllNetworks).toBe(6);
  });

  it("counts a builder once however their address is cased", () => {
    const rows = [row({ daysAgo: 1, deployer: A }), row({ daysAgo: 1, deployer: A.toLowerCase() })];
    const agg = aggregateOverview(rows, { range: 7, net: "all", now: NOW });
    expect(agg.buildersNow).toBe(1);
    expect(agg.topBuilders).toEqual([[A.toLowerCase(), 2]]);
  });

  it("scopes to one network but keeps the all-network total", () => {
    const rows = [row({ daysAgo: 1 }), row({ daysAgo: 1, chainId: 1983 })];
    const agg = aggregateOverview(rows, { range: 30, net: 1983, now: NOW });
    expect(agg.current).toBe(1);
    expect(agg.total).toBe(1);
    expect(agg.totalAllNetworks).toBe(2);
    expect(agg.days).toHaveLength(30);
  });

  it("names the top five templates and folds the rest into Other", () => {
    const rows: FeedRow[] = [];
    const ids = ["t1", "t2", "t3", "t4", "t5", "t6", "t7"];
    ids.forEach((id, i) => {
      for (let k = 0; k < 7 - i; k++) rows.push(row({ daysAgo: 2, templateId: id }));
    });
    rows.push(row({ daysAgo: 40, templateId: "t1" }));
    rows.push(row({ daysAgo: 40, templateId: "t7" }));
    rows.push(row({ daysAgo: 2, templateId: "" }));
    const agg = aggregateOverview(rows, { range: 30, net: "all", now: NOW });
    expect(agg.templates.map((t) => t.key)).toEqual(["t1", "t2", "t3", "t4", "t5", "other"]);
    expect(agg.templates[0]).toMatchObject({ n: 7, before: 1 });
    // t6 (2) + t7 (1) + custom (1)
    expect(agg.templates[5]).toMatchObject({ label: "Other (3)", n: 4, before: 1 });
  });

  it("works for a 180-day range", () => {
    const rows = [row({ daysAgo: 179 }), row({ daysAgo: 180 }), row({ daysAgo: 359 })];
    const agg = aggregateOverview(rows, { range: 180, net: "all", now: NOW });
    expect(agg.days).toHaveLength(180);
    expect(agg.current).toBe(1);
    expect(agg.previous).toBe(2);
  });

  it("ranks the top seven builders", () => {
    const rows: FeedRow[] = [];
    for (let i = 0; i < 9; i++) {
      const who = `0x${(i + 1).toString(16).padStart(40, "0")}`;
      for (let k = 0; k <= i; k++) rows.push(row({ daysAgo: 1, deployer: who }));
    }
    const agg = aggregateOverview(rows, { range: 7, net: "all", now: NOW });
    expect(agg.topBuilders).toHaveLength(7);
    expect(agg.topBuilders[0][1]).toBe(9);
    expect(agg.topBuilders[6][1]).toBe(3);
  });
});

describe("overview table", () => {
  const rows = [
    row({ daysAgo: 0, projectName: "Alpha", deployer: A }),
    row({ daysAgo: 3, projectName: "Beta", deployer: B }),
    row({ daysAgo: 45, projectName: "Gamma", deployer: A, chainId: 1983 }),
    ...Array.from({ length: 10 }, (_, i) => row({ daysAgo: 60 + i, deployer: C })),
  ];
  const scope = { range: 30 as const, net: "all" as const, now: NOW };

  it("pages newest first and counts every view", () => {
    const t = overviewTable(rows, scope, { view: "all", query: "", desc: true, page: 0, me: A });
    expect(t.rows).toHaveLength(TABLE_PAGE);
    expect(t.rows[0].projectName).toBe("Alpha");
    expect(t.total).toBe(13);
    expect(t.pages).toBe(2);
    expect(t.counts).toEqual({ all: 13, period: 2, mine: 2 });
  });

  it("filters by view and search, and sorts oldest first", () => {
    const period = overviewTable(rows, scope, { view: "period", query: "", desc: false, page: 0 });
    expect(period.rows.map((r) => r.projectName)).toEqual(["Beta", "Alpha"]);
    const mine = overviewTable(rows, scope, {
      view: "mine",
      query: "",
      desc: true,
      page: 0,
      me: A.toLowerCase(),
    });
    expect(mine.rows.map((r) => r.projectName)).toEqual(["Alpha", "Gamma"]);
    const search = overviewTable(rows, scope, { view: "all", query: " gam ", desc: true, page: 0 });
    expect(search.total).toBe(1);
    const noWallet = overviewTable(rows, scope, { view: "mine", query: "", desc: true, page: 0 });
    expect(noWallet.total).toBe(0);
    expect(noWallet.counts.mine).toBe(0);
  });

  it("clamps the page and returns everything for the export", () => {
    const last = overviewTable(rows, scope, { view: "all", query: "", desc: true, page: 99 });
    expect(last.page).toBe(1);
    expect(last.rows).toHaveLength(13 - TABLE_PAGE);
    const all = overviewTable(rows, scope, {
      view: "all",
      query: "",
      desc: true,
      page: 1,
      all: true,
    });
    expect(all.rows).toHaveLength(13);
  });

  it("scopes to a network", () => {
    const t = overviewTable(
      rows,
      { ...scope, net: 1983 },
      { view: "all", query: "", desc: true, page: 0 },
    );
    expect(t.total).toBe(1);
    expect(t.counts.all).toBe(1);
  });
});
