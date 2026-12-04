// The hackathon DevStation's leaderboard follows. Dates are the official
// QIE Hackathon 4 window (Official Rules v1.1), stored as ISO with a SAST
// (UTC+2) offset.

export interface Hackathon {
  id: string;
  name: string;
  /** ISO date-time. Null only if a future event has no dates yet. */
  start: string | null;
  end: string | null;
  url: string;
}

export const CURRENT_HACKATHON: Hackathon = {
  id: "qie-hackathon-4",
  name: "QIE Hackathon 4",
  start: "2027-01-15T00:00:00+02:00",
  end: "2027-07-15T23:59:59+02:00",
  url: "https://hackathon.qie.digital",
};

export type Period = "all" | "30d" | "7d" | "hackathon";

const DAY = 24 * 60 * 60 * 1000;

/** The window a period covers, [since, until); null for all time, or for
 *  the hackathon while its dates are unknown. */
export function periodWindow(
  period: Period,
  now = Date.now(),
  hackathon: Hackathon = CURRENT_HACKATHON,
): { since: number; until: number } | null {
  if (period === "7d") return { since: now - 7 * DAY, until: now + 1 };
  if (period === "30d") return { since: now - 30 * DAY, until: now + 1 };
  if (period === "hackathon" && hackathon.start) {
    const since = Date.parse(hackathon.start);
    const until = hackathon.end ? Date.parse(hackathon.end) : now + 1;
    if (Number.isFinite(since) && Number.isFinite(until)) return { since, until };
  }
  return null;
}

export function hackathonAnnounced(h: Hackathon = CURRENT_HACKATHON): boolean {
  return !!h.start && Number.isFinite(Date.parse(h.start));
}
