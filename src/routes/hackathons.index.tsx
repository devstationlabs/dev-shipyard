import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { z } from "zod";
import {
  ArrowRight,
  CalendarClock,
  CalendarDays,
  Coins,
  Flag,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
  Trophy,
  Users,
  X,
} from "lucide-react";
import { PhaseChip } from "@/components/hackathons/bits";
import { Cover } from "@/components/hackathon-app/Cover";
import { card, pill } from "@/components/hackathon-app/summit-styles";
import { day, money, participantsLabel, relative } from "@/lib/hackathons/format";
import { useHackathons } from "@/lib/hackathons/client";
import { SignInHint } from "@/components/hackathons/SignIn";
import type { EventKind, Phase } from "@/lib/hackathons/model";
import { carryParams, carrySearch, type Carry } from "@/lib/hackathons/carry";
import { FEATURED_HACKATHONS, featuredDeadline, featuredPhase } from "@/lib/hackathons/featured";
import { truncateAddress } from "@/lib/wallet";
import { cn } from "@/lib/utils";
import { Loading } from "@/components/shared/Loading";
import { DialogPanel } from "@/components/shared/Dialog";

// DevStation Hackathons' home (hackathon.devstation.online): every hackathon
// and bounty, like Devpost's and DoraHacks' lists. Featured events on top,
// then search, filters and sort beside the results. QIE's hackathons
// (featured.ts) are listed with the rest and open their own pages.
//
// Opened from a deploy screen ("Submit to a hackathon"), it carries the
// contract along and each open event offers "Submit here" with it filled in.

const STATUSES = ["open", "upcoming", "judging", "ended"] as const;
type Status = (typeof STATUSES)[number];
const SORTS = ["ending", "newest", "popular"] as const;
type Sort = (typeof SORTS)[number];

const search = carrySearch.extend({
  kind: z.enum(["hackathon", "bounty"]).optional().catch(undefined),
  q: z.string().max(100).optional().catch(undefined),
  status: z.enum(STATUSES).optional().catch(undefined),
  sort: z.enum(SORTS).optional().catch(undefined),
});

export const Route = createFileRoute("/hackathons/")({
  head: () => ({
    meta: [
      { title: "Hackathons · DevStation" },
      {
        name: "description",
        content:
          "Hackathons and bounties on the QIE blockchain. Find one, form a team, submit what you deployed and get paid.",
      },
    ],
  }),
  validateSearch: search,
  component: Browse,
});

const STATUS_LABEL: Record<Status, string> = {
  open: "Open",
  upcoming: "Upcoming",
  judging: "Judging",
  ended: "Ended",
};
const SORT_LABEL: Record<Sort, string> = {
  ending: "Ending soon",
  newest: "Newest",
  popular: "Most participants",
};

/** One line of the list: a hackathon on DevStation or one run elsewhere. */
interface Row {
  id: string;
  kind: EventKind;
  title: string;
  tagline: string;
  host: string;
  phase: Phase;
  startsAt: number;
  deadline: number;
  prize: string;
  /** People registered (entries and accepted teammates); null when unknown. */
  participants: number | null;
  entries: number | null;
  chains: number[];
  /** Run on the organiser's own platform. */
  external: boolean;
  /** Hosted events: when registration closes, if before the deadline, and
   *  whether it is open now. */
  registrationEndsAt?: number | null;
  registrationOpen?: boolean;
  createdAt: number;
  tracks: string[];
  /** Artwork, when the event has its own. */
  banner?: string;
  tile?: string;
  /** The organiser's time zone, for dates the organiser stated in it. */
  timeZone?: string;
}

function useRows(): { rows: Row[]; loading: boolean; error: string | null; canCreate: boolean } {
  const list = useHackathons();
  const rows = useMemo(() => {
    const now = Date.now();
    const featured: Row[] = FEATURED_HACKATHONS.map((h) => ({
      id: h.id,
      kind: "hackathon",
      title: h.title,
      tagline: h.tagline,
      host: h.organiser.name,
      phase: featuredPhase(h, now),
      startsAt: Date.parse(h.dates.registrationOpens),
      deadline: featuredDeadline(h),
      prize: h.prizePool.total
        ? h.prizePool.total.includes(h.prizePool.currency)
          ? h.prizePool.total
          : `${h.prizePool.total} ${h.prizePool.currency}`
        : `In ${h.prizePool.currency}`,
      timeZone: h.timeZone,
      // Registration is on the organiser's site: shown only when they gave a number.
      participants: h.participants ?? null,
      entries: null,
      chains: h.network === "mainnet" ? [1990] : [1983],
      external: true,
      createdAt: Date.parse(h.dates.registrationOpens),
      tracks: h.tracks.map((t) => t.name),
      banner: h.art?.banner,
      tile: h.art?.tile,
    }));
    const hosted: Row[] = (list.data?.events ?? []).map((e) => ({
      id: e.id,
      kind: e.kind,
      title: e.title,
      tagline: e.tagline,
      host: e.host,
      phase: e.phase,
      startsAt: e.startsAt,
      deadline: e.deadline,
      prize: e.prizePool.length
        ? e.prizePool.map((p) => money(p.amount, p.currency)).join(" + ")
        : "",
      participants: e.participants,
      entries: e.entries,
      chains: e.chains,
      external: false,
      registrationEndsAt: e.registrationEndsAt,
      registrationOpen: e.registrationOpen,
      createdAt: e.createdAt,
      tracks: [],
    }));
    return [...featured, ...hosted];
  }, [list.data]);
  return {
    rows,
    loading: list.isLoading,
    error: list.isError ? (list.error as Error).message : null,
    canCreate: !!list.data?.canCreate,
  };
}

function Browse() {
  const s = Route.useSearch();
  const navigate = Route.useNavigate();
  const { rows, loading, error, canCreate } = useRows();
  const [q, setQ] = useState(s.q ?? "");
  const [statuses, setStatuses] = useState<Status[]>(s.status ? [s.status] : []);
  const [kinds, setKinds] = useState<EventKind[]>(s.kind ? [s.kind] : []);
  const [nets, setNets] = useState<number[]>([]);
  const [sort, setSort] = useState<Sort>(s.sort ?? "ending");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const { kind: _k, q: _q, status: _s, sort: _so, ...carry } = s;
  const carrying: Carry | null = s.contract && s.chainId ? carryParams(carry) : null;

  const needle = q.trim().toLowerCase();
  const order: Record<Phase, number> = { open: 0, upcoming: 1, judging: 2, ended: 3, draft: 4 };
  const shown = rows
    .filter((r) => !statuses.length || statuses.includes(r.phase as Status))
    .filter((r) => !kinds.length || kinds.includes(r.kind))
    .filter((r) => !nets.length || !r.chains.length || r.chains.some((c) => nets.includes(c)))
    .filter(
      (r) =>
        !needle ||
        [r.title, r.tagline, r.host, ...r.tracks].some((v) => v.toLowerCase().includes(needle)),
    )
    .sort((a, b) =>
      sort === "newest"
        ? b.createdAt - a.createdAt
        : sort === "popular"
          ? (b.participants ?? 0) - (a.participants ?? 0)
          : order[a.phase] - order[b.phase] ||
            (a.phase === "ended" ? b.deadline - a.deadline : a.deadline - b.deadline),
    );
  const count = (f: (r: Row) => boolean) => rows.filter(f).length;
  const featured = rows
    .filter((r) => r.external || r.phase === "open")
    .sort(
      (a, b) =>
        Number(b.external) - Number(a.external) ||
        Number(a.phase === "ended") - Number(b.phase === "ended") ||
        a.deadline - b.deadline,
    )
    .slice(0, 3);
  const activeFilters = statuses.length + kinds.length + nets.length;
  const toggle = <T,>(list: T[], v: T, set: (x: T[]) => void) =>
    set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const clear = () => {
    setStatuses([]);
    setKinds([]);
    setNets([]);
    setQ("");
  };

  const filters = (
    <div className="space-y-6">
      <FilterGroup title="Status">
        {STATUSES.map((st) => (
          <Check
            key={st}
            label={STATUS_LABEL[st]}
            count={count((r) => r.phase === st)}
            on={statuses.includes(st)}
            onChange={() => toggle(statuses, st, setStatuses)}
          />
        ))}
      </FilterGroup>
      <FilterGroup title="Type">
        {(["hackathon", "bounty"] as const).map((k) => (
          <Check
            key={k}
            label={k === "hackathon" ? "Hackathons" : "Bounties"}
            count={count((r) => r.kind === k)}
            on={kinds.includes(k)}
            onChange={() => toggle(kinds, k, setKinds)}
          />
        ))}
      </FilterGroup>
      <FilterGroup title="Network">
        {(
          [
            [1990, "QIE Mainnet"],
            [1983, "QIE Testnet"],
          ] as const
        ).map(([c, label]) => (
          <Check
            key={c}
            label={label}
            count={count((r) => r.chains.includes(c))}
            on={nets.includes(c)}
            onChange={() => toggle(nets, c, setNets)}
          />
        ))}
      </FilterGroup>
      {activeFilters > 0 && (
        <button onClick={clear} className="text-sm font-medium text-primary hover:underline">
          Clear filters
        </button>
      )}
    </div>
  );

  return (
    <div>
      {/* Header band */}
      <section className="summit-mesh relative isolate overflow-hidden text-white">
        <div className="relative z-10 mx-auto max-w-6xl px-4 pb-10 pt-28 sm:px-6 sm:pb-12 sm:pt-32">
          <h1 className="text-4xl font-medium tracking-tight sm:text-5xl">Hackathons</h1>
          <p className="mt-2 max-w-xl text-white/75">
            Build on QIE, submit what you ship, get paid on chain.
          </p>
          <div className="mt-7 flex flex-col gap-3 sm:flex-row">
            <label className="relative flex-1 sm:max-w-xl">
              <span className="sr-only">Search hackathons</span>
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-meta" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter")
                    void navigate({ search: (p) => ({ ...p, q: q || undefined }), replace: true });
                }}
                placeholder="Search by name, host or track"
                className="w-full rounded-full bg-white py-3 pl-11 pr-4 text-sm text-[#0b0b0e] shadow-lg placeholder:text-[#7c7c84] focus:outline-none focus:ring-4 focus:ring-white/20"
              />
            </label>
            <Link
              to={canCreate ? "/hackathons/new" : "/hackathons/host"}
              className={cn(pill.glass, "py-3")}
            >
              <Plus className="h-4 w-4" /> {canCreate ? "Create a hackathon" : "Host a hackathon"}
            </Link>
          </div>
          <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm text-white/70">
            <span>
              <span className="font-medium text-white">{count((r) => r.phase === "open")}</span>{" "}
              open now
            </span>
            <span>
              <span className="font-medium text-white">{count((r) => r.phase === "upcoming")}</span>{" "}
              upcoming
            </span>
            <span>
              <span className="font-medium text-white">{rows.length}</span> in total
            </span>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
        <div className="space-y-3 pt-6">
          <SignInHint />
          {carrying && (
            <div className="flex items-start gap-2 rounded-2xl border border-primary/30 bg-primary/5 px-5 py-3.5 text-sm text-foreground">
              <Send className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <span>
                Choose an open event to submit{" "}
                <span className="font-mono text-primary">
                  {truncateAddress(carrying.contract ?? "")}
                </span>{" "}
                to. Your contract and links are filled in for you.
              </span>
            </div>
          )}
        </div>

        {/* Featured */}
        {featured.length > 0 && !needle && !activeFilters && (
          <section className="pt-8">
            <h2 className="text-sm font-medium text-muted-foreground">Featured</h2>
            <div className="-mx-4 mt-3 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-3">
              {featured.map((r) => (
                <FeaturedCard key={r.id} r={r} />
              ))}
            </div>
          </section>
        )}

        {/* Results */}
        <div className="mt-10 grid gap-8 lg:grid-cols-[220px_1fr]">
          <aside className="hidden lg:block">
            <div className="sticky top-24">{filters}</div>
          </aside>

          <section className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-medium text-foreground">
                {loading
                  ? "Hackathons"
                  : `${shown.length} ${shown.length === 1 ? "result" : "results"}`}
              </h2>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setFiltersOpen(true)}
                  className={cn(pill.light, "px-4 py-2 lg:hidden")}
                >
                  <SlidersHorizontal className="h-4 w-4" /> Filters
                  {activeFilters > 0 && (
                    <span className="rounded-full bg-primary px-1.5 text-[11.5px] text-white">
                      {activeFilters}
                    </span>
                  )}
                </button>
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  <span className="hidden sm:inline">Sort</span>
                  <select
                    value={sort}
                    onChange={(e) => setSort(e.target.value as Sort)}
                    className="rounded-full border border-border bg-surface px-3 py-2 text-sm text-foreground shadow-sm focus:border-primary focus:outline-none"
                  >
                    {SORTS.map((o) => (
                      <option key={o} value={o}>
                        {SORT_LABEL[o]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            {activeFilters > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {[
                  ...statuses.map(
                    (v) => [STATUS_LABEL[v], () => toggle(statuses, v, setStatuses)] as const,
                  ),
                  ...kinds.map(
                    (v) =>
                      [
                        v === "hackathon" ? "Hackathons" : "Bounties",
                        () => toggle(kinds, v, setKinds),
                      ] as const,
                  ),
                  ...nets.map(
                    (v) =>
                      [
                        v === 1990 ? "QIE Mainnet" : "QIE Testnet",
                        () => toggle(nets, v, setNets),
                      ] as const,
                  ),
                ].map(([label, remove]) => (
                  <button
                    key={label}
                    onClick={remove}
                    className="inline-flex items-center gap-1 rounded-full bg-foreground px-3 py-1 text-xs font-medium text-background"
                  >
                    {label} <X className="h-3 w-3" />
                  </button>
                ))}
              </div>
            )}

            <div className="mt-5">
              {loading ? (
                <Loading label="Loading hackathons" />
              ) : error ? (
                <p className="text-sm text-danger">{error}</p>
              ) : shown.length === 0 ? (
                <div className={cn(card, "p-10 text-center")}>
                  <Flag className="mx-auto h-6 w-6 text-meta" />
                  <p className="mt-3 text-[15.5px] font-medium text-foreground">
                    {needle || activeFilters ? "Nothing matches that." : "No hackathons yet."}
                  </p>
                  {(needle || activeFilters > 0) && (
                    <button onClick={clear} className={cn(pill.light, "mt-5")}>
                      Clear search and filters
                    </button>
                  )}
                </div>
              ) : (
                <ul className="space-y-3">
                  {shown.map((r) => (
                    <ResultRow key={r.id} r={r} carrying={carrying} />
                  ))}
                </ul>
              )}
            </div>

            <div
              className={cn(
                card,
                "mt-10 flex flex-col items-start gap-4 p-6 sm:flex-row sm:items-center",
              )}
            >
              <div className="flex-1">
                <div className="text-[15.5px] font-medium text-foreground">
                  Run your own hackathon
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  Approved hosts publish hackathons and bounties, invite judges and pay winners on
                  chain.
                </p>
              </div>
              <Link to={canCreate ? "/hackathons/new" : "/hackathons/host"} className={pill.dark}>
                {canCreate ? "Create a hackathon" : "Apply to host"}{" "}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </section>
        </div>
      </div>

      {/* Filters on phones */}
      {filtersOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-black/40 backdrop-blur-sm lg:hidden"
          onClick={() => setFiltersOpen(false)}
        >
          <DialogPanel
            onClose={() => setFiltersOpen(false)}
            labelledBy="hackathon-filters-title"
            className="max-h-[80vh] w-full overflow-y-auto rounded-t-3xl bg-surface p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-5 flex items-center justify-between">
              <h2 id="hackathon-filters-title" className="text-lg font-medium text-foreground">
                Filters
              </h2>
              <button
                onClick={() => setFiltersOpen(false)}
                aria-label="Close"
                className="rounded-full p-1.5 text-meta hover:bg-surface-2"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {filters}
            <button
              onClick={() => setFiltersOpen(false)}
              className={cn(pill.primary, "mt-6 w-full")}
            >
              Show {shown.length} {shown.length === 1 ? "result" : "results"}
            </button>
          </DialogPanel>
        </div>
      )}
    </div>
  );
}

function FilterGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset>
      <legend className="mb-2 text-xs font-medium uppercase tracking-wider text-meta">
        {title}
      </legend>
      <div className="space-y-1">{children}</div>
    </fieldset>
  );
}

function Check({
  label,
  count,
  on,
  onChange,
}: {
  label: string;
  count: number;
  on: boolean;
  onChange: () => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm text-foreground hover:bg-surface-2/60">
      <input
        type="checkbox"
        checked={on}
        onChange={onChange}
        className="h-4 w-4 rounded accent-[var(--color-primary)]"
      />
      <span className="flex-1">{label}</span>
      <span className="text-xs tabular-nums text-meta">{count}</span>
    </label>
  );
}

function FeaturedCard({ r }: { r: Row }) {
  return (
    <Link
      to="/hackathons/$id"
      params={{ id: r.id }}
      className="group flex w-[85%] shrink-0 snap-start flex-col overflow-hidden rounded-2xl text-white shadow-lg transition hover:-translate-y-0.5 sm:w-auto"
      style={{
        background:
          "radial-gradient(90% 120% at 100% 0%, rgba(242,90,44,0.5), transparent 55%), radial-gradient(70% 90% at 0% 100%, rgba(96,104,140,0.65), transparent 60%), #0b0b0e",
      }}
    >
      {r.banner && (
        <div className="aspect-[16/9] overflow-hidden">
          <img
            src={r.banner}
            alt={`${r.title} banner`}
            loading="lazy"
            className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.02]"
          />
        </div>
      )}
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 ring-1 ring-inset ring-white/15">
            <span className="h-1.5 w-1.5 rounded-full bg-primary" />
            {STATUS_LABEL[r.phase as Status] ?? r.phase}
          </span>
          <span className="truncate text-white/60">{r.host}</span>
        </div>
        <h3 className={cn("text-xl font-medium tracking-tight", r.banner ? "mt-3" : "mt-5")}>
          {r.title}
        </h3>
        {r.tagline && <p className="mt-1 line-clamp-2 text-sm text-white/70">{r.tagline}</p>}
        {registrationNote(r) && (
          <div className="mt-3 inline-flex items-center gap-1.5 self-start rounded-full bg-white/10 px-2.5 py-1 text-xs text-white/85 ring-1 ring-inset ring-white/15">
            <CalendarClock className="h-3.5 w-3.5" /> {registrationNote(r)}
          </div>
        )}
        <div className="mt-auto flex items-end justify-between gap-3 pt-6">
          <div className="min-w-0">
            <div className="text-[11.5px] uppercase tracking-wider text-white/50">Prizes</div>
            <div className="text-lg font-medium">{r.prize || "—"}</div>
            {r.participants !== null && (
              <div className="mt-1.5 flex items-center gap-1.5 text-sm text-white/70">
                <Users className="h-3.5 w-3.5" /> {participantsLabel(r.participants)}
              </div>
            )}
          </div>
          <ArrowRight className="h-5 w-5 shrink-0 text-white/70 transition group-hover:translate-x-0.5 group-hover:text-white" />
        </div>
      </div>
    </Link>
  );
}

/** A hosted event's registration window, while it still matters: "Registration
 *  closes in 2 days" when it closes before the deadline, and "Registration
 *  closed" once it has while submissions are still open. Null otherwise. */
function registrationNote(r: Row): string | null {
  if (r.external || (r.phase !== "upcoming" && r.phase !== "open")) return null;
  if (r.registrationOpen)
    return r.registrationEndsAt ? `Registration closes ${relative(r.registrationEndsAt)}` : null;
  return "Registration closed";
}

function RegistrationLine({ r }: { r: Row }) {
  const note = registrationNote(r);
  if (!note) return null;
  return (
    <div
      className={cn(
        "mt-2.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
        r.registrationOpen ? "bg-info/10 text-info" : "bg-surface-2 text-muted-foreground",
      )}
    >
      <CalendarClock className="h-3.5 w-3.5" />
      {note}
    </div>
  );
}

function ResultRow({ r, carrying }: { r: Row; carrying: Carry | null }) {
  const upcoming = r.phase === "upcoming";
  return (
    <li className={cn(card, "group overflow-hidden transition hover:-translate-y-0.5")}>
      <div className="flex flex-col sm:flex-row">
        <Link
          to="/hackathons/$id"
          params={{ id: r.id }}
          className="relative block sm:w-48 sm:shrink-0"
          tabIndex={-1}
          aria-hidden
        >
          {r.tile && r.banner ? (
            <div className="h-full overflow-hidden">
              {/* The wide banner on phones, the square tile beside the text. */}
              <img
                src={r.banner}
                alt=""
                loading="lazy"
                className="aspect-[16/9] w-full object-cover sm:hidden"
              />
              <img
                src={r.tile}
                alt=""
                loading="lazy"
                className="hidden h-full w-full object-cover transition duration-500 group-hover:scale-[1.03] sm:block"
              />
            </div>
          ) : (
            <div className="h-28 overflow-hidden sm:h-full [&>div]:aspect-auto [&>div]:h-full">
              <Cover title={r.title} />
            </div>
          )}
        </Link>
        <div className="flex min-w-0 flex-1 flex-col gap-4 p-5 md:flex-row">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <PhaseChip phase={r.phase} />
              {r.kind === "bounty" && (
                <span className="rounded-full bg-surface-2 px-2.5 py-1 text-xs text-foreground">
                  Bounty
                </span>
              )}
              {r.external && (
                <span className="rounded-full bg-surface-2 px-2.5 py-1 text-xs text-foreground">
                  Featured
                </span>
              )}
            </div>
            <Link
              to="/hackathons/$id"
              params={{ id: r.id }}
              className="mt-2.5 block text-lg font-medium tracking-tight text-foreground group-hover:text-primary"
            >
              {r.title}
            </Link>
            <div className="mt-0.5 text-sm text-muted-foreground">by {r.host}</div>
            {r.tagline && (
              <p className="mt-2 line-clamp-2 text-sm text-foreground/80">{r.tagline}</p>
            )}
            <RegistrationLine r={r} />
            {r.chains.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {r.chains.map((c) => (
                  <span
                    key={c}
                    className="rounded-full border border-border px-2.5 py-0.5 text-[11.5px] text-muted-foreground"
                  >
                    {c === 1990 ? "QIE Mainnet" : "QIE Testnet"}
                  </span>
                ))}
              </div>
            )}
          </div>
          <dl className="grid shrink-0 grid-cols-3 gap-3 text-sm md:w-44 md:grid-cols-1 md:gap-2.5 md:border-l md:border-border md:pl-5">
            <div>
              <dt className="flex items-center gap-1.5 text-xs text-meta">
                <Coins className="h-3.5 w-3.5" /> Prizes
              </dt>
              <dd className="mt-0.5 truncate font-medium text-foreground">{r.prize || "—"}</dd>
            </div>
            <div>
              <dt className="flex items-center gap-1.5 text-xs text-meta">
                <CalendarDays className="h-3.5 w-3.5" />{" "}
                {upcoming ? "Opens" : r.phase === "open" ? "Closes" : "Closed"}
              </dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {!upcoming && !Number.isFinite(r.deadline)
                  ? "To be announced"
                  : day(upcoming ? r.startsAt : r.deadline, r.timeZone)}
              </dd>
              {r.phase !== "ended" &&
                r.phase !== "judging" &&
                (upcoming || Number.isFinite(r.deadline)) && (
                  <dd className="text-xs text-meta">
                    {relative(upcoming ? r.startsAt : r.deadline)}
                  </dd>
                )}
            </div>
            {r.participants === null ? (
              <div>
                <dt className="flex items-center gap-1.5 text-xs text-meta">
                  <Trophy className="h-3.5 w-3.5" /> Hosted by
                </dt>
                <dd className="mt-0.5 truncate font-medium text-foreground">{r.host}</dd>
              </div>
            ) : (
              <div>
                <dt className="flex items-center gap-1.5 text-xs text-meta">
                  <Users className="h-3.5 w-3.5" /> Registered
                </dt>
                <dd className="mt-0.5 truncate font-medium text-foreground">
                  {participantsLabel(r.participants)}
                </dd>
              </div>
            )}
          </dl>
        </div>
      </div>
      {carrying && r.phase === "open" && !r.external && (
        <div className="border-t border-border px-5 py-3">
          <Link
            to="/hackathons/$id/submit"
            params={{ id: r.id }}
            search={carrying}
            className={cn(pill.primary, "py-2")}
          >
            <Send className="h-3.5 w-3.5" /> Submit here
          </Link>
        </div>
      )}
    </li>
  );
}
