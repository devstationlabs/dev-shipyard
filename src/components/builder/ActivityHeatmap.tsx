import { useEffect, useMemo, useRef } from "react";
import { cn } from "@/lib/utils";
import { buildHeatmap } from "@/lib/builder/activity";

// A year of shipping at a glance, one square per day. Every square counts
// things that happened on chain or in the builder's own work that day. Click
// a day to see what happened on it.

const LEVEL = [
  "bg-surface-2",
  "bg-primary/25",
  "bg-primary/45",
  "bg-primary/70",
  "bg-primary",
] as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CELL = 11;
const GAP = 3;
/** Rows are Sunday first; label Mon, Wed and Fri on their own rows. */
const DAY_LABELS = ["", "Mon", "", "Wed", "", "Fri", ""];

const fmtDay = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });

export function ActivityHeatmap({
  timestamps,
  selected,
  onSelect,
}: {
  timestamps: number[];
  /** UTC midnight of the selected day, if any. */
  selected?: number | null;
  onSelect?: (day: number | null) => void;
}) {
  const map = useMemo(() => buildHeatmap(timestamps), [timestamps]);

  // A month is labelled over the week its 1st falls in, and only when the
  // previous label is at least three columns back, so labels never collide
  // (the old rule put "Nov" and "Dec" on top of each other at the edges).
  const labels = useMemo(() => {
    let last = -10;
    return map.weeks.map((week, i) => {
      const first = week.find((d) => new Date(d.date).getUTCDate() === 1);
      // Not in the last three columns either: a label there runs off the edge.
      if (!first || i - last < 3 || i > map.weeks.length - 4) return "";
      last = i;
      return MONTHS[new Date(first.date).getUTCMonth()];
    });
  }, [map]);

  // Open on the latest weeks: on a narrow screen the year scrolls, and the
  // recent end is the part anyone came to see.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [map]);

  return (
    <div>
      <div ref={scroller} className="overflow-x-auto pb-1">
        <div className="inline-grid" style={{ gridTemplateColumns: `28px auto` }}>
          <span />
          <div className="relative h-4 font-mono text-[9.5px] text-meta">
            {labels.map((label, i) =>
              label ? (
                <span key={i} className="absolute top-0" style={{ left: i * (CELL + GAP) }}>
                  {label}
                </span>
              ) : null,
            )}
          </div>
          <div
            className="sticky left-0 z-[1] flex flex-col bg-surface font-mono text-[9.5px] text-meta"
            style={{ gap: GAP }}
          >
            {DAY_LABELS.map((d, i) => (
              <span key={i} className="leading-none" style={{ height: CELL }}>
                {d}
              </span>
            ))}
          </div>
          <div className="flex" style={{ gap: GAP }}>
            {map.weeks.map((week, w) => (
              <div key={w} className="flex flex-col" style={{ gap: GAP }}>
                {week.map((day) =>
                  day.inRange ? (
                    <button
                      key={day.date}
                      type="button"
                      onClick={() =>
                        onSelect?.(selected === day.date || day.count === 0 ? null : day.date)
                      }
                      title={`${day.count} ${day.count === 1 ? "action" : "actions"} on ${fmtDay(day.date)}`}
                      aria-label={`${day.count} actions on ${fmtDay(day.date)}`}
                      className={cn(
                        "rounded-[2px] transition",
                        LEVEL[day.level],
                        day.count > 0 && onSelect && "hover:ring-1 hover:ring-foreground/60",
                        selected === day.date && "ring-2 ring-foreground",
                      )}
                      style={{ width: CELL, height: CELL }}
                    />
                  ) : (
                    <span key={day.date} style={{ width: CELL, height: CELL }} />
                  ),
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 font-mono text-[10.5px] text-meta">
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <span>
            <span className="text-foreground">{map.total}</span> actions in the last year
          </span>
          <span>
            <span className="text-foreground">{map.activeDays}</span> active days
          </span>
          <span>
            longest streak <span className="text-foreground">{map.longestStreak}d</span>
          </span>
          {map.currentStreak > 0 && (
            <span>
              current streak <span className="text-foreground">{map.currentStreak}d</span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          less
          {LEVEL.map((cls, i) => (
            <span key={i} className={cn("h-[10px] w-[10px] rounded-[2px]", cls)} />
          ))}
          more
        </div>
      </div>
    </div>
  );
}
