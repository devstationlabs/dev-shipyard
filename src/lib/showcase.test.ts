import { describe, expect, test } from "bun:test";
import { emptyCounts } from "@/lib/leaderboard";
import {
  appHost,
  canFramePreview,
  combineBoards,
  coverFor,
  filterApps,
  monogram,
  showcaseStats,
  sortApps,
  spotlightApp,
  type ShowcaseApp,
} from "./showcase";

const A = "0x" + "a".repeat(40);
const B = "0x" + "b".repeat(40);

const apps: ShowcaseApp[] = [
  { siteId: "1", url: "https://zeta.devstation.online", name: "zeta", owner: A, updatedAt: 1 },
  {
    siteId: "2",
    url: "https://alpha.devstation.online",
    name: "Alpha Swap",
    owner: B,
    tagline: "Swap QIE tokens",
    updatedAt: 3,
  },
  { siteId: "3", url: "https://mid.devstation.online", name: "Mid", owner: A, updatedAt: 2 },
];

describe("showcase apps", () => {
  test("search matches name, tagline and host, every word", () => {
    expect(filterApps(apps, "swap").map((a) => a.siteId)).toEqual(["2"]);
    expect(filterApps(apps, "qie tokens").map((a) => a.siteId)).toEqual(["2"]);
    expect(filterApps(apps, "mid.devstation").map((a) => a.siteId)).toEqual(["3"]);
    expect(filterApps(apps, "  ")).toHaveLength(3);
    expect(filterApps(apps, "swap nothing")).toEqual([]);
  });

  test("sorts newest first or by name, case-insensitively", () => {
    expect(sortApps(apps, "newest").map((a) => a.siteId)).toEqual(["2", "3", "1"]);
    expect(sortApps(apps, "name").map((a) => a.name)).toEqual(["Alpha Swap", "Mid", "zeta"]);
  });

  test("the spotlight is the most recently updated app", () => {
    expect(spotlightApp(apps)?.siteId).toBe("2");
    expect(spotlightApp([])).toBeNull();
  });

  test("host falls back to the raw string", () => {
    expect(appHost("https://x.devstation.online/a")).toBe("x.devstation.online");
    expect(appHost("not a url")).toBe("not a url");
  });
});

describe("combineBoards", () => {
  test("adds chain activity, takes DevStation records once, ranks everyone", () => {
    const ranked = combineBoards([
      [{ address: A, counts: { ...emptyCounts(), contracts: 2, apps: 1 } }],
      [
        { address: A, counts: { ...emptyCounts(), contracts: 3, apps: 1 } },
        { address: B, counts: { ...emptyCounts(), contracts: 1 } },
      ],
    ]);
    expect(ranked.map((r) => r.address)).toEqual([A, B]);
    expect(ranked[0].counts.contracts).toBe(5);
    expect(ranked[0].counts.apps).toBe(1);
    expect(ranked[0].rank).toBe(1);
  });

  test("stats count every builder and their contracts", () => {
    const ranked = combineBoards([
      [
        { address: A, counts: { ...emptyCounts(), contracts: 4 } },
        { address: B, counts: { ...emptyCounts(), contracts: 2 } },
      ],
    ]);
    expect(showcaseStats(apps, ranked)).toEqual({ apps: 3, builders: 2, contracts: 6 });
    expect(showcaseStats(undefined, undefined)).toEqual({
      apps: null,
      builders: null,
      contracts: null,
    });
  });
});

describe("covers", () => {
  test("are deterministic", () => {
    expect(coverFor("site-1")).toEqual(coverFor("site-1"));
    const c = coverFor("anything");
    expect(c.hueA).toBeGreaterThanOrEqual(0);
    expect(c.hueA).toBeLessThan(360);
  });

  test("monograms", () => {
    expect(monogram("Alpha Swap")).toBe("AS");
    expect(monogram("zeta")).toBe("ZE");
    expect(monogram("qie-dex v2")).toBe("QD");
    expect(monogram("!!!")).toBe("?");
  });
});

describe("canFramePreview", () => {
  const consoleOrigin = "https://console.devstation.online";
  test("only on the console, only for published apps over https", () => {
    const url = "https://app.devstation.online";
    expect(canFramePreview(url, consoleOrigin, consoleOrigin, "devstation.online")).toBe(true);
    expect(canFramePreview(url, "http://localhost:3000", consoleOrigin, "devstation.online")).toBe(
      false,
    );
    expect(canFramePreview(url, null, consoleOrigin, "devstation.online")).toBe(false);
    expect(
      canFramePreview("https://evil.example", consoleOrigin, consoleOrigin, "devstation.online"),
    ).toBe(false);
    expect(
      canFramePreview(
        "http://app.devstation.online",
        consoleOrigin,
        consoleOrigin,
        "devstation.online",
      ),
    ).toBe(false);
  });
});
