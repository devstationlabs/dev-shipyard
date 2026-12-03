import { describe, expect, test } from "bun:test";
import { appHost, coverFor, filterApps, monogram, sortApps, type ShowcaseApp } from "./showcase";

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

  test("host falls back to the raw string", () => {
    expect(appHost("https://x.devstation.online/a")).toBe("x.devstation.online");
    expect(appHost("not a url")).toBe("not a url");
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
