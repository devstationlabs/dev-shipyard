import { Trophy } from "lucide-react";
import type { BuildStatus } from "@/lib/hackathons/model";
import { cn } from "@/lib/utils";

// Where a build stands in a hackathon: SUBMITTED, SHORTLISTED or WINNER.

export const STATUS_LABEL: Record<BuildStatus, string> = {
  submitted: "Submitted",
  shortlisted: "Shortlisted",
  winner: "Winner",
};

const STYLE: Record<BuildStatus, string> = {
  submitted: "bg-surface-2 text-muted-foreground ring-border",
  shortlisted: "bg-warning/15 text-[oklch(0.5_0.12_70)] ring-warning/30",
  winner: "bg-success/15 text-success ring-success/30",
};

export function StatusPill({ status, className }: { status: BuildStatus; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide ring-1 ring-inset",
        STYLE[status],
        className,
      )}
    >
      {status === "winner" && <Trophy className="h-3 w-3" />}
      {STATUS_LABEL[status]}
    </span>
  );
}
