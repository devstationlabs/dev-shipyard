import { describe, expect, it } from "bun:test";
import { QIE_HACKATHON_3, featuredPhase, featuredWinners } from "./featured";

describe("QIE Hackathon 3.0 listing", () => {
  const h = QIE_HACKATHON_3;

  it("carries QIE's official dates and weights", () => {
    expect(h.officialUrl).toBe("https://hackathon.qie.digital");
    expect(h.judging.reduce((n, c) => n + c.weight, 0)).toBe(100);
    expect(h.tracks).toHaveLength(5);
    expect(h.prizePool.total).toBe("$17,000");
  });

  it("is open until the deadline, judging until winners, then ended", () => {
    expect(featuredPhase(h, Date.parse("2026-07-15T00:00:00Z"))).toBe("upcoming");
    expect(featuredPhase(h, Date.parse("2026-10-01T00:00:00Z"))).toBe("open");
    expect(featuredPhase(h, Date.parse("2026-12-02T09:00:00Z"))).toBe("judging");
    expect(featuredPhase(h, Date.parse("2026-12-11T00:00:00Z"))).toBe("ended");
  });

  it("reads QIE's published winners in order, keeping only http(s) links", async () => {
    const fetcher = (async () =>
      Response.json({
        submissions: [
          { status: "second_place", projectName: "Beta", demoUrl: "javascript:alert(1)" },
          {
            status: "first_place",
            projectName: "Alpha",
            teamName: "A-Team",
            demoUrl: "https://a.app",
          },
          { status: "submitted", projectName: "Not a winner" },
        ],
      })) as unknown as typeof fetch;
    const winners = await featuredWinners(h, fetcher);
    expect(winners.map((w) => w.project)).toEqual(["Alpha", "Beta"]);
    expect(winners[0]).toMatchObject({ place: "1st place", team: "A-Team", url: "https://a.app" });
    expect(winners[1].url).toBeUndefined();
  });

  it("shows no winners when QIE's API fails or has none yet", async () => {
    const down = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await featuredWinners(h, down)).toEqual([]);
    const empty = (async () => Response.json({ submissions: [] })) as unknown as typeof fetch;
    expect(await featuredWinners(h, empty)).toEqual([]);
  });
});
