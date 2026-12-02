import { describe, expect, it } from "bun:test";
import { builderPoints, tierForPoints } from "@/lib/leaderboard";
import type { BuilderChain, BuilderOverview } from "@/lib/api/builder.functions";
import { standingFor, summarize } from "./dashboard-model";

const A = "0x1111111111111111111111111111111111111111";
const C1 = "0x00000000000000000000000000000000000000c1";

function chain(over: Partial<BuilderChain> = {}): BuilderChain {
  return {
    chainId: 1990,
    name: "QIE Mainnet",
    testnet: false,
    deployments: null,
    rank: null,
    marketplace: null,
    labels: null,
    wallet: null,
    ...over,
  };
}

const overview = (chains: BuilderChain[]): BuilderOverview =>
  ({ address: A, chains, sites: [] }) as unknown as BuilderOverview;

const market = (
  over: Partial<NonNullable<BuilderChain["marketplace"]>> = {},
): NonNullable<BuilderChain["marketplace"]> => ({
  listings: [],
  sales: 0,
  paidDeploys: 0,
  tipsReceived: 0,
  purchases: 0,
  earned: { QIE: "0", QUSDC: "0" },
  tips: { QIE: "0", QUSDC: "0" },
  pending: { QIE: "0", QUSDC: "0" },
  events: [],
  eventsAvailable: true,
  earningsAvailable: true,
  ...over,
});

describe("dashboard earnings", () => {
  it("totals mainnet earnings and tips when they could be read", () => {
    const m = summarize(
      overview([
        chain({
          marketplace: market({
            earned: { QIE: "5", QUSDC: "0" },
            tips: { QIE: "2", QUSDC: "1" },
          }),
        }),
      ]),
    );
    expect(m.earningsAvailable).toBe(true);
    expect(m.earnedMainnet).toEqual({ QIE: 7n, QUSDC: 1n });
  });

  it("flags earnings as unavailable instead of presenting a zero", () => {
    const m = summarize(
      overview([
        chain({ marketplace: market({ earningsAvailable: false, eventsAvailable: false }) }),
      ]),
    );
    expect(m.earningsAvailable).toBe(false);
  });
});

describe("dashboard model", () => {
  it("does not list a deploy's automatic label as a second event", () => {
    const m = summarize(
      overview([
        chain({
          deployments: {
            total: 1,
            items: [
              {
                contractAddress: C1,
                templateId: "simple-erc20",
                projectName: "lorem",
                deployedAt: 1000,
                txHash: "0xd1",
                verified: true,
              },
            ],
            verified: 1,
            checked: 1,
            templatesPublished: null,
            templateDeploys: null,
          },
          labels: [{ address: C1, name: "lorem", category: "Token", at: 1001, txHash: "0xl1" }],
        }),
      ]),
    );
    expect(m.events.map((e) => e.title)).toEqual(["Deployed lorem"]);
    // Still counted as a named contract.
    expect(m.labels).toHaveLength(1);
  });

  it("keeps one current label per contract, and lists a real rename", () => {
    const m = summarize(
      overview([
        chain({
          labels: [
            { address: C1, name: "LOREM", category: "Token", at: 2000, txHash: "0xl2" },
            { address: C1, name: "lorem", category: "Token", at: 1000, txHash: "0xl1" },
          ],
        }),
      ]),
    );
    expect(m.labels.map((l) => l.name)).toEqual(["LOREM"]);
    expect(m.events.map((e) => e.title)).toEqual(["Labeled LOREM"]);
  });

  it("scores standing with the leaderboard's own formula, on mainnet only", () => {
    const m = summarize(
      overview([
        chain({
          deployments: {
            total: 11,
            items: [],
            verified: 0,
            checked: 0,
            templatesPublished: null,
            templateDeploys: 0,
          },
          rank: { rank: 3, of: 9 },
        }),
        chain({
          chainId: 1983,
          name: "QIE Testnet",
          testnet: true,
          deployments: {
            total: 50,
            items: [],
            verified: 0,
            checked: 0,
            templatesPublished: null,
            templateDeploys: 0,
          },
        }),
      ]),
    );
    const points = builderPoints({ contracts: 11, apps: 0 });
    expect(m.standing.points).toBe(points);
    expect(m.standing.tier).toBe(tierForPoints(points));
    expect(m.standing.rank).toEqual({ rank: 3, of: 9 });
  });

  it("reports progress to the next tier, and none past the top", () => {
    expect(standingFor({}).next).toEqual({ tier: "builder", at: 20 });
    const top = standingFor({ contracts: 100, listings: 100, sales: 100, deploys: 100 });
    expect(top.tier).toBe("veteran");
    expect(top.next).toBeNull();
    expect(top.progress).toBe(1);
  });
});
