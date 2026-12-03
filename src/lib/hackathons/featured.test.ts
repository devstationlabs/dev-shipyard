import { describe, expect, it } from "bun:test";
import {
  FEATURED_HACKATHONS,
  QIE_HACKATHON_3,
  QIE_HACKATHON_4,
  featuredDeadline,
  featuredPhase,
  featuredWinners,
} from "./featured";

describe("QIE Hackathon 3.0 listing", () => {
  const h = QIE_HACKATHON_3;

  it("carries QIE's official dates and weights", () => {
    expect(h.officialUrl).toBe("https://hackathon.qie.digital");
    expect(h.judging.reduce((n, c) => n + c.weight, 0)).toBe(100);
    expect(h.tracks).toHaveLength(5);
    expect(h.prizePool.total).toBe("$17,000");
  });

  it("is closed: listed as ended whatever the dates say", () => {
    expect(h.closed).toBe(true);
    for (const at of ["2026-10-01T00:00:00Z", "2026-12-02T09:00:00Z", "2027-02-01T00:00:00Z"])
      expect(featuredPhase(h, Date.parse(at))).toBe("ended");
  });

  it("carries no payout dates or milestone payout terms", () => {
    const text = JSON.stringify(h);
    expect(text).not.toMatch(
      /December 10|10 December|Dec 10[^,]*payout|50%|phase-1 payout|50\/50/i,
    );
    expect(h.faq.some((f) => /payout/i.test(f.question))).toBe(false);
  });

  it("would be open until the deadline, judging until winners, then ended", () => {
    const open = { ...h, closed: false };
    expect(featuredPhase(open, Date.parse("2026-07-15T00:00:00Z"))).toBe("upcoming");
    expect(featuredPhase(open, Date.parse("2026-10-01T00:00:00Z"))).toBe("open");
    expect(featuredPhase(open, Date.parse("2026-12-02T09:00:00Z"))).toBe("judging");
    expect(featuredPhase(open, Date.parse("2026-12-11T00:00:00Z"))).toBe("ended");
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

describe("QIE Hackathon 4 listing", () => {
  const h = QIE_HACKATHON_4;

  it("is listed first and starts on 15 January 2027", () => {
    expect(FEATURED_HACKATHONS[0]).toBe(h);
    expect(featuredPhase(h, Date.parse("2026-12-20T00:00:00Z"))).toBe("upcoming");
    expect(featuredPhase(h, Date.parse("2027-01-14T22:59:00Z"))).toBe("upcoming");
    expect(featuredPhase(h, Date.parse("2027-01-15T00:00:00Z"))).toBe("open");
  });

  it("stays open until QIE announces a deadline, which is never guessed", () => {
    expect(h.dates.submissionDeadline).toBeUndefined();
    expect(featuredDeadline(h)).toBe(Infinity);
    expect(featuredPhase(h, Date.parse("2027-06-01T00:00:00Z"))).toBe("open");
    expect(h.prizePool.total).toBeUndefined();
    expect(h.grandPrizes).toEqual([]);
  });

  it("pays USDT, by QIE, only to a KYC-verified QIE ID, entered on DevStation", () => {
    expect(h.prizePool.currency).toBe("USDT");
    expect(h.payoutTo).toBe("kyc-qie-id");
    expect(h.entry).toBe("devstation");
    expect(h.prizePool.payoutModel).toMatch(/KYC/);
    expect(h.prizePool.payoutModel).toMatch(/never sends prizes/);
  });
});
