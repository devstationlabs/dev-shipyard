// The hackathon DevStation's leaderboard follows. QIE has not published the
// dates of Hackathon 4 yet: until `start` is set, the leaderboard offers the
// last 7 and 30 days instead of a hackathon period. Set the dates here (ISO,
// UTC) when they are announced; nothing else needs to change.

export interface Hackathon {
  id: string;
  name: string;
  /** ISO date-time, UTC. Null until announced. */
  start: string | null;
  end: string | null;
  url: string;
}

export const CURRENT_HACKATHON: Hackathon = {
  id: "qie-hackathon-4",
  name: "QIE Hackathon 4",
  start: null,
  end: null,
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
