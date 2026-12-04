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

  it("is listed first and opens 15 January 2027, 00:00 SAST", () => {
    expect(FEATURED_HACKATHONS[0]).toBe(h);
    expect(h.dates.registrationOpens).toBe("2027-01-15T00:00:00+02:00");
    expect(featuredPhase(h, Date.parse("2026-12-20T00:00:00Z"))).toBe("upcoming");
    expect(featuredPhase(h, Date.parse("2027-01-14T21:59:00Z"))).toBe("upcoming");
    expect(featuredPhase(h, Date.parse("2027-01-14T22:00:00Z"))).toBe("open");
  });

  it("closes at 15 July 2027, 23:59 SAST, then judges until 5 August", () => {
    expect(h.dates.submissionDeadline).toBe("2027-07-15T23:59:59+02:00");
    expect(h.dates.winnersAnnounced).toBe("2027-08-05T23:59:59+02:00");
    expect(featuredDeadline(h)).toBe(Date.parse("2027-07-15T23:59:59+02:00"));
    expect(featuredPhase(h, Date.parse("2027-07-15T21:59:59Z"))).toBe("open");
    expect(featuredPhase(h, Date.parse("2027-07-15T22:00:00Z"))).toBe("judging");
    expect(featuredPhase(h, Date.parse("2027-08-05T21:59:59Z"))).toBe("judging");
    expect(featuredPhase(h, Date.parse("2027-08-05T22:00:00Z"))).toBe("ended");
  });

  it("pays QUSDC, by QIE, only to a KYC-verified QIE ID, entered on DevStation", () => {
    expect(h.prizePool.total).toBe("25,000 QUSDC");
    expect(h.prizePool.currency).toBe("QUSDC");
    expect(h.payoutTo).toBe("kyc-qie-id");
    expect(h.entry).toBe("devstation");
    expect(h.prizePool.payoutModel).toMatch(/KYC/);
    expect(h.prizePool.payoutModel).toMatch(/never sends prizes/);
    expect(h.prizePool.payoutModel).toMatch(/QUSDC/);
    expect(h.prizePool.payoutModel).toMatch(/50%/);
    expect(h.prizePool.payoutModel).toMatch(/native coin/);
    expect(h.prizePool.payoutModel).not.toMatch(/USDT/);
  });

  it("publishes the official prize split, tracks, judging weights and 100+ user gate", () => {
    expect(h.grandPrizes.map((p) => p.amount)).toEqual([
      "7,500 QUSDC",
      "4,500 QUSDC",
      "3,000 QUSDC",
    ]);
    expect(h.tracks).toHaveLength(5);
    expect(h.tracks.every((tr) => tr.prize === "750 QUSDC")).toBe(true);
    expect(h.specialAwards.map((a) => a.place)).toEqual([
      "Most Traction",
      "Community Choice",
      "Best Student Team",
    ]);
    expect(h.judging.reduce((n, c) => n + c.weight, 0)).toBe(100);
    expect(JSON.stringify(h)).toMatch(/100(\+)? real active users|at least 100 real active users/i);
  });
});
