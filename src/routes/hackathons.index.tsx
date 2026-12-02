import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import {
  ArrowRight,
  Award,
  CalendarDays,
  Flag,
  Plus,
  Rocket,
  Search,
  Send,
  Trophy,
  Users,
} from "lucide-react";
import { PhaseChip, buttonCls } from "@/components/hackathons/bits";
import { money, relative } from "@/lib/hackathons/format";
import { useHackathons } from "@/lib/hackathons/client";
import { SignInHint } from "@/components/hackathons/SignIn";
import type { EventKind, ListItem } from "@/lib/hackathons/model";
import { carryParams, carrySearch, type Carry } from "@/lib/hackathons/carry";
import {
  FEATURED_HACKATHONS,
  featuredPhase,
  type FeaturedHackathon,
} from "@/lib/hackathons/featured";
import { useMe } from "@/lib/users/client";
import { consoleHref } from "@/lib/site-hosts";
import { truncateAddress } from "@/lib/wallet";
import { cn } from "@/lib/utils";

// DevStation Hackathons' home (hackathon.devstation.online): featured
// hackathons, then every hackathon and bounty, filterable. Opened from a
// deploy screen ("Submit to a hackathon"), it carries the contract along and
// each open event offers "Submit here" with it filled in.

const search = carrySearch.extend({
  kind: z.enum(["hackathon", "bounty"]).optional().catch(undefined),
});

export const Route = createFileRoute("/hackathons/")({
  head: () => ({
    meta: [
      { title: "DevStation Hackathons: build on QIE, ship, get paid" },
      {
        name: "description",
        content:
          "Hackathons and bounties on the QIE blockchain. Register, form a team, submit what you deployed and get paid.",
      },
    ],
  }),
  validateSearch: search,
  component: HackathonsHome,
});

type StatusFilter = "all" | "open" | "upcoming" | "judging" | "ended";
const STATUS: Array<[StatusFilter, string]> = [
  ["all", "All"],
  ["open", "Open"],
  ["upcoming", "Upcoming"],
  ["judging", "Judging"],
  ["ended", "Ended"],
];

function HackathonsHome() {
  const s = Route.useSearch();
  const [kind, setKind] = useState<EventKind>(s.kind ?? "hackathon");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [q, setQ] = useState("");
  const list = useHackathons();
  const me = useMe();
  const { kind: _kind, ...carry } = s;
  const carrying: Carry | null = s.contract && s.chainId ? carryParams(carry) : null;
  const needle = q.trim().toLowerCase();
  const order = ["open", "upcoming", "judging", "ended", "draft"];
  const events = (list.data?.events ?? [])
    .filter((e) => e.kind === kind)
    .filter((e) => status === "all" || e.phase === status)
    .filter(
      (e) => !needle || [e.title, e.tagline, e.host].some((v) => v?.toLowerCase().includes(needle)),
    )
    .sort((a, b) => order.indexOf(a.phase) - order.indexOf(b.phase) || a.deadline - b.deadline);
  const featured = kind === "hackathon" ? FEATURED_HACKATHONS : [];

  return (
    <div>
      {/* Hero */}
      <section className="border-b border-border bg-gradient-to-b from-primary/10 to-background">
        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          <p className="font-mono text-xs font-semibold uppercase tracking-widest text-primary">
            DevStation Hackathons
          </p>
          <h1 className="mt-3 max-w-3xl text-4xl font-extrabold tracking-tight text-foreground sm:text-5xl">
            Build on QIE. Ship it. Get paid.
          </h1>
          <p className="mt-4 max-w-2xl text-lg text-muted-foreground">
            Hackathons and bounties for the QIE ecosystem. Find one, form a team, deploy with
            DevStation and submit the contract you shipped.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href="#browse" className={cn(buttonCls, "px-5 py-2.5 text-sm")}>
              Browse hackathons <ArrowRight className="h-4 w-4" />
            </a>
            <Link
              to="/hackathons/host"
              className="inline-flex items-center gap-2 rounded-md border border-border bg-background/60 px-5 py-2.5 text-sm font-semibold text-foreground hover:bg-surface-2"
            >
              <Plus className="h-4 w-4" /> Host a hackathon
            </Link>
            {!me.data?.user && (
              <Link
                to="/hackathons/signin"
                className="inline-flex items-center gap-2 rounded-md border border-border bg-background/60 px-5 py-2.5 text-sm font-semibold text-foreground hover:bg-surface-2"
              >
                Sign in
              </Link>
            )}
            <a
              href={consoleHref("/overview")}
              className="inline-flex items-center gap-2 rounded-md border border-border bg-background/60 px-5 py-2.5 text-sm font-semibold text-foreground hover:bg-surface-2"
            >
              <Rocket className="h-4 w-4" /> Open the DevStation console
            </a>
          </div>
          <div className="mt-10 grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-3">
            {[
              [Users, "Register with email", "One account for every hackathon and team."],
              [Rocket, "Build on QIE", "Templates, AI and a browser IDE in DevStation."],
              [Trophy, "Submit and win", "Judged on what you deploy; prizes paid on chain."],
            ].map(([Icon, title, body]) => {
              const I = Icon as typeof Users;
              return (
                <div key={title as string} className="flex gap-3">
                  <I className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                  <div>
                    <div className="text-sm font-semibold text-foreground">{title as string}</div>
                    <div className="text-xs text-muted-foreground">{body as string}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <div id="browse" className="mx-auto max-w-6xl scroll-mt-16 space-y-8 px-4 py-10 sm:px-6">
        <SignInHint />
        {carrying && (
          <div className="flex items-start gap-2 rounded-lg border border-primary/40 bg-primary/5 px-4 py-3 text-sm text-foreground">
            <Send className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <span>
              Choose an event to submit{" "}
              <span className="font-mono text-primary">
                {truncateAddress(carrying.contract ?? "")}
              </span>{" "}
              to. Your contract and links are filled in for you.
            </span>
          </div>
        )}

        {featured.length > 0 && (
          <section>
            <h2 className="text-lg font-bold text-foreground">Featured</h2>
            <div className="mt-4 space-y-4">
              {featured.map((h) => (
                <FeaturedCard key={h.id} h={h} />
              ))}
            </div>
          </section>
        )}

        <section>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex gap-1 border-b border-border" role="tablist">
              {(["hackathon", "bounty"] as const).map((k) => (
                <button
                  key={k}
                  role="tab"
                  aria-selected={kind === k}
                  onClick={() => setKind(k)}
                  className={cn(
                    "-mb-px border-b-2 px-3 py-2 text-sm",
                    kind === k
                      ? "border-primary font-semibold text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  {k === "hackathon" ? "Hackathons" : "Bounties"}
                </button>
              ))}
            </div>
            <Link
              to={list.data?.canCreate ? "/hackathons/new" : "/hackathons/host"}
              className={buttonCls}
            >
              <Plus className="h-3.5 w-3.5" />{" "}
              {list.data?.canCreate ? "Create a hackathon" : "Host a hackathon"}
            </Link>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <label className="relative min-w-[220px] flex-1 sm:max-w-sm">
              <span className="sr-only">Search events</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-meta" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search by name or host"
                className="w-full rounded-md border border-border bg-background py-2 pl-9 pr-3 text-sm text-foreground placeholder:text-meta focus:border-primary focus:outline-none"
              />
            </label>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Status">
              {STATUS.map(([v, label]) => (
                <button
                  key={v}
                  onClick={() => setStatus(v)}
                  aria-pressed={status === v}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs",
                    status === v
                      ? "border-primary bg-primary/10 font-semibold text-primary"
                      : "border-border text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-6">
            {list.isLoading ? (
              <p className="text-sm text-meta">Loading…</p>
            ) : list.isError ? (
              <p className="text-sm text-danger">{(list.error as Error).message}</p>
            ) : events.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-10 text-center">
                {kind === "hackathon" ? (
                  <Flag className="mx-auto h-6 w-6 text-meta" />
                ) : (
                  <Award className="mx-auto h-6 w-6 text-meta" />
                )}
                <p className="mt-3 text-sm text-foreground">
                  {needle || status !== "all"
                    ? "Nothing matches those filters."
                    : `No ${kind === "hackathon" ? "other hackathons" : "bounties"} on DevStation yet.`}
                </p>
                <p className="mt-1 text-xs text-meta">
                  Want to host one?{" "}
                  <a
                    href="mailto:devstationlabs@gmail.com"
                    className="text-primary hover:underline"
                  >
                    Talk to DevStation
                  </a>
                  .
                </p>
              </div>
            ) : (
              <ul className="grid gap-4 md:grid-cols-2">
                {events.map((e) => (
                  <EventCard key={e.id} event={e} carrying={carrying} />
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function FeaturedCard({ h }: { h: FeaturedHackathon }) {
  const phase = featuredPhase(h);
  const status =
    phase === "open"
      ? { text: "Accepting submissions", cls: "bg-success/15 text-success" }
      : phase === "judging"
        ? { text: "Judging · winners Dec 10", cls: "bg-warning/15 text-warning" }
        : phase === "upcoming"
          ? { text: "Opens soon", cls: "bg-primary/15 text-primary" }
          : { text: "Ended", cls: "bg-surface-2 text-meta" };
  return (
    <Link
      to="/hackathons/$id"
      params={{ id: h.id }}
      className="group block overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-primary/15 via-surface to-surface transition-colors hover:border-primary/60"
    >
      <div className="grid gap-6 p-6 sm:p-8 md:grid-cols-[1fr_auto] md:items-center">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={cn("rounded-full px-2.5 py-1 font-semibold", status.cls)}>
              {status.text}
            </span>
            <span className="rounded-full border border-border px-2.5 py-1 text-foreground">
              by {h.organiser.name}
            </span>
            <span className="rounded-full border border-border px-2.5 py-1 text-meta">
              {h.edition}
            </span>
          </div>
          <h3 className="mt-3 text-2xl font-extrabold text-foreground group-hover:text-primary sm:text-3xl">
            {h.title}
          </h3>
          <p className="mt-1 font-semibold text-primary">{h.tagline}</p>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">{h.summary}</p>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {h.tracks.map((t) => (
              <span
                key={t.name}
                className="rounded-full bg-background/70 px-2.5 py-0.5 text-[10.5px] text-foreground"
              >
                {t.emoji} {t.name}
              </span>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 md:w-64 md:grid-cols-1">
          <div className="rounded-lg border border-border bg-background/70 p-4">
            <div className="text-xs text-meta">Prize pool</div>
            <div className="text-2xl font-bold text-foreground">{h.prizePool.total}</div>
          </div>
          <div className="rounded-lg border border-border bg-background/70 p-4">
            <div className="flex items-center gap-1 text-xs text-meta">
              <CalendarDays className="h-3.5 w-3.5" /> Winners announced
            </div>
            <div className="text-lg font-bold text-foreground">Dec 10, 2026</div>
          </div>
        </div>
      </div>
    </Link>
  );
}

function EventCard({ event: e, carrying }: { event: ListItem; carrying: Carry | null }) {
  return (
    <li className="flex flex-col rounded-xl border border-border bg-surface p-5 transition-colors hover:border-primary/50">
      <div className="flex items-start justify-between gap-2">
        <Link
          to="/hackathons/$id"
          params={{ id: e.id }}
          className="text-base font-semibold text-foreground hover:text-primary"
        >
          {e.title}
        </Link>
        <PhaseChip phase={e.phase} />
      </div>
      <p className="mt-1 text-xs text-meta">by {e.host}</p>
      {e.tagline && <p className="mt-2 text-sm text-muted-foreground">{e.tagline}</p>}
      <dl className="mt-4 grid grid-cols-3 gap-2 text-xs">
        <div>
          <dt className="text-meta">Prizes</dt>
          <dd className="font-medium text-foreground">
            {e.prizePool.length
              ? e.prizePool.map((p) => money(p.amount, p.currency)).join(" + ")
              : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-meta">{e.phase === "upcoming" ? "Opens" : "Deadline"}</dt>
          <dd className="font-medium text-foreground">
            {relative(e.phase === "upcoming" ? e.startsAt : e.deadline)}
          </dd>
        </div>
        <div>
          <dt className="text-meta">Entries</dt>
          <dd className="font-medium text-foreground">
            {e.entries} · {e.participants} joined
          </dd>
        </div>
      </dl>
      {carrying && e.phase === "open" && (
        <Link
          to="/hackathons/$id/submit"
          params={{ id: e.id }}
          search={carrying}
          className={cn(buttonCls, "mt-4 self-start")}
        >
          <Send className="h-3.5 w-3.5" /> Submit here
        </Link>
      )}
    </li>
  );
}
