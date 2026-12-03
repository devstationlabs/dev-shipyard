import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Lock, Search, Star, Trophy, Undo2 } from "lucide-react";
import { inputCls } from "@/components/hackathons/bits";
import type { FeaturedHackathon } from "@/lib/hackathons/featured";
import { needsPayoutId, takesBuilds } from "@/lib/hackathons/featured-builds";
import type { BuildStatus } from "@/lib/hackathons/model";
import {
  featuredBuildsAction,
  useFeaturedBuilds,
  type FeaturedBuild,
} from "@/lib/hackathons/client";
import { cn } from "@/lib/utils";
import { ProjectCard } from "./ProjectCard";
import { SectionHead } from "./summit";
import { card } from "./summit-styles";
import { STATUS_LABEL } from "./StatusPill";
import { Loading } from "@/components/shared/Loading";

// The Builds of a hackathon: what people built for it. They stay private
// until the host makes them public; each builder always sees their own.

export const PRIVATE_NOTE = "Private until the host publishes";
/** Your own build while it is only submitted: the public sees shortlisted
 *  builds and winners only. */
export const UNLISTED_NOTE = "Only your team sees this until it is shortlisted";

/** The host's switch: builds private or public, with a line on what it means. */
/** Why making builds public while submissions are open needs a second
 *  thought: other teams, still building, see the shortlisted ones. */
export const EARLY_PUBLIC_WARNING =
  "Submissions are still open: other teams will see the shortlisted builds before the deadline, and could borrow their ideas. Most hosts wait until the deadline.";

export function BuildsVisibility({
  isPublic,
  busy,
  onChange,
  whoSees,
  stillOpen = false,
}: {
  isPublic: boolean;
  busy: boolean;
  onChange: (makePublic: boolean) => void;
  /** Who sees private builds, e.g. "organisers, judges and each team". */
  whoSees: string;
  /** Submissions are still open (before the deadline): warn before going public. */
  stillOpen?: boolean;
}) {
  const toggle = () => {
    if (
      !isPublic &&
      stillOpen &&
      !confirm(`${EARLY_PUBLIC_WARNING}\n\nMake the builds public now?`)
    )
      return;
    onChange(!isPublic);
  };
  return (
    <div className={cn(card, "flex items-center gap-4 p-4 text-left sm:p-5")}>
      <div className="min-w-0 flex-1">
        <div className="text-[15.5px] font-medium text-foreground">
          Builds are {isPublic ? "public" : "private"}
        </div>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {isPublic
            ? "Everyone sees the shortlisted builds and winners."
            : `Only ${whoSees} see them. Switch on to show the shortlisted builds and winners to everyone.`}
        </p>
        {stillOpen && (
          <p className="mt-1.5 text-sm font-medium text-foreground" role="note">
            {EARLY_PUBLIC_WARNING}
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={isPublic}
        aria-label="Make builds public"
        disabled={busy}
        onClick={toggle}
        className={cn(
          "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
          isPublic ? "border-primary bg-primary" : "border-border bg-surface-2",
        )}
      >
        <span
          className={cn(
            "inline-block h-[22px] w-[22px] rounded-full bg-white shadow transition-transform motion-reduce:transition-none",
            isPublic ? "translate-x-[22px]" : "translate-x-[2px]",
          )}
        />
      </button>
    </div>
  );
}

/** Shown in place of the builds while the host keeps them private. */
export function BuildsPrivate({ children }: { children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-border px-5 py-8 text-center">
      <Lock className="mx-auto h-5 w-5 text-meta" />
      <p className="mt-3 text-[15.5px] font-medium text-foreground">
        The host hasn't published the builds yet
      </p>
      {children && <p className="mt-1 text-sm text-muted-foreground">{children}</p>}
    </div>
  );
}

export type StatusFilter = "all" | BuildStatus;
const FILTERS: Array<[StatusFilter, string]> = [
  ["all", "All"],
  ["submitted", "Submitted"],
  ["shortlisted", "Shortlisted"],
  ["winner", "Winners"],
];

/** A host's filter chips, with how many builds have each status. */
export function StatusFilters({
  statuses,
  value,
  onChange,
}: {
  statuses: BuildStatus[];
  value: StatusFilter;
  onChange: (f: StatusFilter) => void;
}) {
  return (
    <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
      {FILTERS.map(([f, label]) => {
        const n = f === "all" ? statuses.length : statuses.filter((x) => x === f).length;
        return (
          <button
            key={f}
            type="button"
            aria-pressed={value === f}
            onClick={() => onChange(f)}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm transition",
              value === f
                ? "bg-foreground font-medium text-background"
                : "bg-surface-2 text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
            <span
              className={cn(
                "rounded-full px-1.5 text-[11.5px] tabular-nums",
                value === f ? "bg-background/20" : "bg-surface",
              )}
            >
              {n}
            </span>
          </button>
        );
      })}
    </div>
  );
}

const actionCls =
  "inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-1 text-xs font-medium text-foreground transition hover:bg-surface-2 disabled:opacity-50";

/** A host's buttons on one build: shortlist, mark as winner, or back. A
 *  hosted event passes its own `winner` control (winners are picked with a
 *  prize on its judging page). */
export function StatusActions({
  status,
  busy,
  onChange,
  winner,
}: {
  status: BuildStatus;
  busy: boolean;
  onChange: (s: BuildStatus) => void;
  winner?: ReactNode;
}) {
  // A winner picked with a prize is changed on the judging page.
  if (status === "winner" && winner) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {status === "submitted" && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onChange("shortlisted")}
          className={actionCls}
        >
          <Star className="h-3 w-3" /> Shortlist
        </button>
      )}
      {status !== "winner" &&
        (winner ?? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onChange("winner")}
            className={actionCls}
          >
            <Trophy className="h-3 w-3" /> Mark as winner
          </button>
        ))}
      {status !== "submitted" && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onChange(status === "winner" ? "shortlisted" : "submitted")}
          className={cn(actionCls, "text-muted-foreground")}
        >
          <Undo2 className="h-3 w-3" /> Back to{" "}
          {STATUS_LABEL[status === "winner" ? "shortlisted" : "submitted"].toLowerCase()}
        </button>
      )}
    </div>
  );
}

const matches = (b: FeaturedBuild, q: string) =>
  !q || [b.title, b.tagline, ...b.builtWith].some((x) => x.toLowerCase().includes(q.toLowerCase()));

/** A featured hackathon's Builds section (inside its Band). */
export function FeaturedBuilds({ h }: { h: FeaturedHackathon }) {
  const q = useFeaturedBuilds(h.id);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");
  const v = q.data;

  const setStatus = async (projectId: string, status: BuildStatus) => {
    setBusy(true);
    try {
      const saved = await featuredBuildsAction({
        action: "status",
        id: h.id,
        projectId,
        status,
      });
      qc.setQueryData(["featured-builds", h.id], saved);
      toast.success(`Marked ${STATUS_LABEL[status].toLowerCase()}`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const setPublic = async (makePublic: boolean) => {
    setBusy(true);
    try {
      const saved = await featuredBuildsAction({
        action: "visibility",
        id: h.id,
        public: makePublic,
      });
      qc.setQueryData(["featured-builds", h.id], saved);
      toast.success(makePublic ? "Builds are public" : "Builds are private");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const open = v ? v.buildsPublic || v.admin : false;
  // Your own build is always listed for you, even while the public sees only
  // the shortlisted ones.
  const list = v
    ? open
      ? [...v.builds, ...v.mine.filter((m) => !v.builds.some((b) => b.id === m.id))]
      : v.mine
    : [];
  const shown = list.filter(
    (b) => matches(b, search.trim()) && (filter === "all" || b.status === filter),
  );
  const mine = new Set(v?.mine.map((b) => b.id) ?? []);
  const adding = takesBuilds(h, Date.now());

  return (
    <>
      <SectionHead eyebrow="Builds" title="What builders made.">
        Projects their teams added from DevStation.{" "}
        {h.entry === "devstation"
          ? `Judging and prizes are ${h.organiser.name}'s.`
          : `Prize entries are still made on ${h.organiser.name}'s site.`}
      </SectionHead>
      <div className="mx-auto mt-10 max-w-5xl space-y-5">
        {v?.admin && (
          <BuildsVisibility
            isPublic={v.buildsPublic}
            busy={busy}
            onChange={setPublic}
            whoSees="admins and each build's team"
            stillOpen={adding}
          />
        )}
        {q.isLoading ? (
          <Loading label="Loading builds" />
        ) : q.isError || !v ? (
          <p className="text-center text-sm text-muted-foreground">
            Could not load the builds. Try again later.
          </p>
        ) : (
          <>
            {!open && (
              <BuildsPrivate>
                {v.mine.length
                  ? "Your build is listed below. Only your team sees it for now."
                  : "Shortlisted builds and winners appear here once the host publishes them."}
              </BuildsPrivate>
            )}
            {v.admin && list.length > 0 && (
              <StatusFilters
                statuses={list.map((b) => b.status)}
                value={filter}
                onChange={setFilter}
              />
            )}
            {list.length > 3 && (
              <label className="relative block">
                <span className="sr-only">Search builds</span>
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-meta" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search builds"
                  className={cn(inputCls, "pl-10")}
                />
              </label>
            )}
            {open && list.length === 0 && (
              <p className="rounded-2xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">
                {v.admin ? "No builds yet." : "Shortlisted builds and winners will appear here."}
              </p>
            )}
            {list.length > 0 && shown.length === 0 && (
              <p className="text-center text-sm text-muted-foreground">
                {search.trim()
                  ? `No build matches "${search.trim()}".`
                  : "No builds with this status."}
              </p>
            )}
            {shown.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {shown.map((b) => (
                  <ProjectCard
                    key={b.id}
                    p={b}
                    linkTitle
                    showEvent={false}
                    showStatus
                    note={
                      v.admin && needsPayoutId(h)
                        ? b.payout
                          ? `Prize to ${b.payout.qieId} (${b.payout.address.slice(0, 6)}…${b.payout.address.slice(-4)}), KYC checked ${new Date(b.payout.verifiedAt).toLocaleDateString()}`
                          : "No payout QIE ID: cannot be marked a winner"
                        : !mine.has(b.id) || v.admin
                          ? undefined
                          : !v.buildsPublic
                            ? PRIVATE_NOTE
                            : b.status === "submitted"
                              ? UNLISTED_NOTE
                              : undefined
                    }
                    actions={
                      v.admin ? (
                        <StatusActions
                          status={b.status}
                          busy={busy}
                          onChange={(s) => setStatus(b.id, s)}
                        />
                      ) : undefined
                    }
                  />
                ))}
              </div>
            )}
            {adding && (
              <p className="text-center text-sm text-muted-foreground">
                Built something for it? Open your project on{" "}
                <Link to="/hackathons/me" className="font-medium text-foreground hover:underline">
                  My projects
                </Link>{" "}
                and choose Submit to a hackathon.
              </p>
            )}
          </>
        )}
      </div>
    </>
  );
}
