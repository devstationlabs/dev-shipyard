// Formatting for the hackathon pages: prize amounts and moments in time.

import { formatAmount, normaliseAmount, type Currency } from "./model";

/** A prize amount as typed by the organiser: grouped, never rounded. */
export function money(amount: string | number, currency: Currency) {
  const n = normaliseAmount(amount);
  return `${n ? formatAmount(n) : String(amount)} ${currency}`;
}

/** A moment in the reader's own time zone, with the zone named so nobody
 *  mistakes it for the organiser's. */
export function when(ms: number) {
  // Spelled out: dateStyle/timeStyle cannot be combined with timeZoneName.
  return new Date(ms).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

/** A calendar date, e.g. "Nov 30, 2026". In a fixed zone (UTC unless the
 *  event names its own), so the server's render and the browser's agree. */
export function day(ms: number, timeZone = "UTC") {
  return new Date(ms).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone,
  });
}

/** The same moment in UTC, for people in other zones. */
export function utc(ms: number) {
  return `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** The reader's time zone, e.g. "Europe/London (UTC+01:00)". */
export function localZone(at = Date.now()) {
  const name = Intl.DateTimeFormat().resolvedOptions().timeZone || "local time";
  const off = -new Date(at).getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const abs = Math.abs(off);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${name} (UTC${sign}${hh}:${mm})`;
}

/** "in 3 days", "2 hours ago". */
export function relative(ms: number, now = Date.now()) {
  const d = ms - now;
  const abs = Math.abs(d);
  const units: Array<[number, Intl.RelativeTimeFormatUnit]> = [
    [86_400_000, "day"],
    [3_600_000, "hour"],
    [60_000, "minute"],
  ];
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  for (const [size, unit] of units) if (abs >= size) return rtf.format(Math.round(d / size), unit);
  return rtf.format(0, "minute");
}

/** "128 participants", "1 participant". Grouped the same way on the server
 *  and in the browser, so a rendered page and its hydration agree. */
export function participantsLabel(n: number) {
  return `${n.toLocaleString("en-US")} ${n === 1 ? "participant" : "participants"}`;
}
