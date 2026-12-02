import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import {
  ArrowRight,
  Award,
  CalendarDays,
  Coins,
  Flag,
  Plus,
  Rocket,
  Search,
  Send,
  Trophy,
  UserPlus,
  Users,
} from "lucide-react";
import { PhaseChip } from "@/components/hackathons/bits";
import {
  Band,
  Closing,
  Faq,
  Hero,
  HeroBadge,
  HeroMeta,
  SectionHead,
  Stats,
  Ticket,
} from "@/components/hackathon-app/summit";
import { card, pill, tint } from "@/components/hackathon-app/summit-styles";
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
import { consoleHref } from "@/lib/site-hosts";
import { truncateAddress } from "@/lib/wallet";
import { cn } from "@/lib/utils";

// DevStation Hackathons' home (hackathon.devstation.online), laid out like an
// event site: a dark hero, why it exists with the figures, how it works, the
// featured hackathon, every hackathon and bounty (filterable), hosting, FAQ
// and a closing call with a countdown.
//
// Opened from a deploy screen ("Submit to a hackathon"), it carries the
// contract along and each open event offers "Submit here" with it filled in.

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

const STEPS = [
  {
    icon: UserPlus,
    title: "Register",
    body: "One free account with your email for every hackathon, team and payout.",
  },
  {
    icon: Users,
    title: "Team up",
    body: "Enter solo or invite teammates by email. Captains manage the team and the entry.",
  },
  {
    icon: Rocket,
    title: "Build on QIE",
    body: "Templates, an AI pair, Remix and one-click deploys to QIE in the DevStation console.",
  },
  {
    icon: Trophy,
    title: "Submit and get paid",
    body: "Submit the contract you shipped. Judges score it, and prizes are paid on chain.",
  },
];

const FAQ = [
  {
    question: "Who can take part?",
    answer:
      "Anyone with an account. Each hackathon sets its own rules, such as team size, the networks it accepts and who may win, on its page.",
  },
  {
    question: "Do I need a wallet to register?",
    answer:
      "No. You register with your email. Link a wallet from your account when you want to receive prizes or have your deploys checked.",
  },
  {
    question: "How are submissions judged?",
    answer:
      "Each event names its judges and criteria. Judges score every entry against them, and DevStation checks that a submitted contract was really deployed by the team.",
  },
  {
    question: "How are prizes paid?",
    answer:
      "On chain, to the winner's linked wallet, by the host. Each payout shows its transaction once it is sent.",
  },
  {
    question: "Can I host my own hackathon or bounty?",
    answer: (
      <>
        Yes. Apply from{" "}
        <Link to="/hackathons/host" className="font-medium text-primary hover:underline">
          Host a hackathon
        </Link>
        . Once DevStation approves you, you can create events, invite judges and pay winners.
      </>
    ),
  },
];

function HackathonsHome() {
  const s = Route.useSearch();
  const [kind, setKind] = useState<EventKind>(s.kind ?? "hackathon");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [q, setQ] = useState("");
  const list = useHackathons();
  const { kind: _kind, ...carry } = s;
  const carrying: Carry | null = s.contract && s.chainId ? carryParams(carry) : null;
  const needle = q.trim().toLowerCase();
  const order = ["open", "upcoming", "judging", "ended", "draft"];
  const allEvents = list.data?.events ?? [];
  const events = allEvents
    .filter((e) => e.kind === kind)
    .filter((e) => status === "all" || e.phase === status)
    .filter(
      (e) => !needle || [e.title, e.tagline, e.host].some((v) => v?.toLowerCase().includes(needle)),
    )
    .sort((a, b) => order.indexOf(a.phase) - order.indexOf(b.phase) || a.deadline - b.deadline);
  const featured = FEATURED_HACKATHONS[0];

  const hackathonCount = allEvents.filter((e) => e.kind === "hackathon").length;
  const projectCount = allEvents.reduce((n, e) => n + e.entries, 0);
  const builderCount = allEvents.reduce((n, e) => n + e.participants, 0);
  const now = Date.now();
  const nextFeatured = featured?.timeline.find((m) => Date.parse(m.end) > now);
  const nextDeadline = allEvents
    .filter((e) => e.phase === "open" && e.deadline > now)
    .sort((a, b) => a.deadline - b.deadline)[0];
  const countdown = nextFeatured
    ? { to: Date.parse(nextFeatured.end), label: `${featured.title}: ${nextFeatured.label}` }
    : nextDeadline
      ? { to: nextDeadline.deadline, label: `${nextDeadline.title}: submissions close` }
      : undefined;

  return (
    <div>
      <Hero>
        <div className="mx-auto max-w-4xl text-center">
          {featured && (
            <Link to="/hackathons/$id" params={{ id: featured.id }}>
              <HeroBadge>
                <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-[#0b0b0e]">
                  Live
                </span>
                {featured.title} · {featured.prizePool.total} in prizes
                <ArrowRight className="h-3.5 w-3.5" />
              </HeroBadge>
            </Link>
          )}
          <h1 className="mt-7 text-balance text-[44px] font-medium leading-[1.02] tracking-[-0.03em] sm:text-7xl lg:text-[88px]">
            Hackathons for people who ship <span className="text-white/55">on QIE.</span>
          </h1>
          <p className="mx-auto mt-6 max-w-xl text-pretty text-base leading-relaxed text-white/75 sm:text-lg">
            Find a hackathon or bounty, form a team, build with DevStation and submit the contract
            you deployed. Judged on what you ship, paid on chain.
          </p>
          <div className="mt-9 flex flex-wrap justify-center gap-3">
            <a href="#browse" className={pill.primary}>
              Browse hackathons <ArrowRight className="h-4 w-4" />
            </a>
            <Link to="/hackathons/host" className={pill.glass}>
              Host a hackathon
            </Link>
          </div>
        </div>
        <HeroMeta
          items={[
            {
              icon: <Coins />,
              text: featured
                ? `${featured.prizePool.total} live prize pool`
                : "Prizes paid on chain",
            },
            {
              icon: <Flag />,
              text: plural(hackathonCount + FEATURED_HACKATHONS.length, "hackathon"),
            },
            { icon: <Rocket />, text: "Built on QIE Mainnet and Testnet" },
          ]}
        />
      </Hero>

      {/* Why */}
      <Band>
        <SectionHead
          eyebrow="Why DevStation Hackathons"
          title="Judged on what you ship, not on the slides."
        >
          Every entry is a contract deployed on QIE, checked against the team that submitted it.
          Registration is one email account, building happens in the browser, and prizes go straight
          to the winner's wallet.
        </SectionHead>
        <div className="mt-14">
          <Stats
            items={[
              {
                value: featured ? featured.prizePool.total.replace(",000", "K") : "—",
                label: "In live prizes",
              },
              { value: hackathonCount + FEATURED_HACKATHONS.length, label: "Hackathons listed" },
              ...(projectCount > 0
                ? [
                    { value: projectCount, label: "Projects submitted" },
                    { value: builderCount, label: "Builders taking part" },
                  ]
                : [
                    { value: "$0", label: "To enter, always" },
                    { value: 2, label: "QIE networks supported" },
                  ]),
            ]}
          />
        </div>
      </Band>

      {/* How it works */}
      <Band white>
        <SectionHead eyebrow="How it works" title="From sign-up to payout in four steps.">
          Everything a team needs lives in one place, and each step links to the next.
        </SectionHead>
        <div className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((step, i) => {
            const t = tint(i);
            const Icon = step.icon;
            return (
              <div key={step.title} className="rounded-2xl p-5" style={{ background: t.bg }}>
                <div className="flex items-center justify-between">
                  <span
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full text-white"
                    style={{ background: t.ink }}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="font-mono text-xs" style={{ color: t.ink }}>
                    0{i + 1}
                  </span>
                </div>
                <h3 className="mt-8 text-lg font-medium text-foreground">{step.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
              </div>
            );
          })}
        </div>
      </Band>

      {/* Featured */}
      {featured && <FeaturedSpotlight h={featured} />}

      {/* Browse */}
      <Band id="browse">
        <SectionHead eyebrow="Hackathons and bounties" title="Pick one and start building.">
          Open events take entries now. Upcoming ones open soon; ended ones show their winners.
        </SectionHead>

        <div className="mx-auto mt-10 max-w-4xl space-y-4">
          <SignInHint />
          {carrying && (
            <div className="flex items-start gap-2 rounded-2xl border border-primary/30 bg-primary/5 px-5 py-3.5 text-sm text-foreground">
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
        </div>

        <div className="mt-8 flex flex-col items-center gap-4">
          <div
            className="inline-flex rounded-full bg-surface-2 p-1 ring-1 ring-inset ring-border"
            role="tablist"
          >
            {(["hackathon", "bounty"] as const).map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={kind === k}
                onClick={() => setKind(k)}
                className={cn(
                  "rounded-full px-5 py-1.5 text-sm font-medium transition",
                  kind === k
                    ? "bg-surface text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {k === "hackathon" ? "Hackathons" : "Bounties"}
              </button>
            ))}
          </div>
          <div className="flex w-full flex-wrap items-center justify-center gap-2">
            <label className="relative w-full sm:w-72">
              <span className="sr-only">Search events</span>
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-meta" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search by name or host"
                className="w-full rounded-full border border-border bg-surface py-2 pl-10 pr-4 text-sm text-foreground shadow-sm placeholder:text-meta focus:border-primary focus:outline-none"
              />
            </label>
            <div className="flex flex-wrap justify-center gap-1.5" role="group" aria-label="Status">
              {STATUS.map(([v, label]) => (
                <button
                  key={v}
                  onClick={() => setStatus(v)}
                  aria-pressed={status === v}
                  className={cn(
                    "rounded-full px-3.5 py-1.5 text-xs font-medium transition",
                    status === v
                      ? "bg-foreground text-background"
                      : "bg-surface text-muted-foreground ring-1 ring-inset ring-border hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-10">
          {list.isLoading ? (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className={cn(card, "h-64 animate-pulse")} />
              ))}
            </div>
          ) : list.isError ? (
            <p className="text-center text-sm text-danger">{(list.error as Error).message}</p>
          ) : events.length === 0 ? (
            <div className={cn(card, "mx-auto max-w-xl p-10 text-center")}>
              {kind === "hackathon" ? (
                <Flag className="mx-auto h-6 w-6 text-meta" />
              ) : (
                <Award className="mx-auto h-6 w-6 text-meta" />
              )}
              <p className="mt-3 text-[15px] font-medium text-foreground">
                {needle || status !== "all"
                  ? "Nothing matches those filters."
                  : kind === "hackathon"
                    ? "No other hackathons yet."
                    : "No bounties yet."}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                Hosts approved by DevStation publish them here.
              </p>
              <Link to="/hackathons/host" className={cn(pill.dark, "mt-5")}>
                Host one <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          ) : (
            <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {events.map((e, i) => (
                <EventTicket key={e.id} event={e} n={i + 1} carrying={carrying} />
              ))}
            </ul>
          )}
        </div>
      </Band>

      {/* Hosts */}
      <Band white>
        <SectionHead eyebrow="For hosts" title="Run your hackathon where QIE builders already are.">
          Approved hosts create hackathons and bounties, invite judges by email, score entries in
          one place and pay winners on chain.
        </SectionHead>
        <div className="mx-auto mt-12 grid max-w-4xl border-y border-border sm:grid-cols-3 sm:divide-x sm:divide-border">
          {[
            [
              "Apply once",
              "Tell us about your organisation and event. We review every application.",
            ],
            [
              "Publish and judge",
              "Tracks, prizes, judges and deadlines; entries arrive with their contracts.",
            ],
            [
              "Pay on chain",
              "Pay each winner from your wallet. The transaction is shown on the event.",
            ],
          ].map(([t, d]) => (
            <div key={t} className="px-6 py-8 text-center">
              <div className="text-[15px] font-medium text-foreground">{t}</div>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{d}</p>
            </div>
          ))}
        </div>
        <div className="mt-10 text-center">
          <Link
            to={list.data?.canCreate ? "/hackathons/new" : "/hackathons/host"}
            className={pill.light}
          >
            <Plus className="h-4 w-4" />
            {list.data?.canCreate ? "Create a hackathon" : "Apply to host"}
          </Link>
        </div>
      </Band>

      {/* FAQ */}
      <Band>
        <SectionHead eyebrow="FAQ" title="Questions, answered." />
        <div className="mt-10">
          <Faq items={FAQ} />
        </div>
      </Band>

      <Closing
        eyebrow={featured ? `${featured.title} · ${featured.edition}` : "DevStation Hackathons"}
        title="Ship something real."
        actions={
          <>
            <a href="#browse" className={pill.primary}>
              Find a hackathon <ArrowRight className="h-4 w-4" />
            </a>
            <a href={consoleHref("/overview")} className={pill.glass}>
              Open the console
            </a>
          </>
        }
        countdown={countdown}
      >
        Register with your email, build on QIE in the browser and submit what you deploy.
      </Closing>
    </div>
  );
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function FeaturedSpotlight({ h }: { h: FeaturedHackathon }) {
  const phase = featuredPhase(h);
  const status =
    phase === "open"
      ? "Accepting submissions"
      : phase === "judging"
        ? "Judging now"
        : phase === "upcoming"
          ? "Opens soon"
          : "Ended";
  const winners = new Date(h.dates.winnersAnnounced).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
  return (
    <Band>
      <SectionHead eyebrow="Featured" title={h.title}>
        {h.summary}
      </SectionHead>
      <Link
        to="/hackathons/$id"
        params={{ id: h.id }}
        className="group mt-12 block overflow-hidden rounded-3xl text-white shadow-2xl transition-transform hover:-translate-y-0.5"
        style={{
          background:
            "radial-gradient(90% 120% at 100% 0%, rgba(242,90,44,0.5), transparent 55%), radial-gradient(70% 90% at 0% 100%, rgba(96,104,140,0.65), transparent 60%), #0b0b0e",
        }}
      >
        <div className="grid gap-10 p-7 sm:p-10 lg:grid-cols-[1.4fr_1fr]">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 ring-1 ring-inset ring-white/15">
                <span className="h-1.5 w-1.5 rounded-full bg-primary" /> {status}
              </span>
              <span className="text-white/60">
                {h.edition} · by {h.organiser.name}
              </span>
            </div>
            <h3 className="mt-6 text-3xl font-medium tracking-tight sm:text-5xl">{h.tagline}</h3>
            <div className="mt-6 flex flex-wrap gap-1.5">
              {h.tracks.map((t, i) => (
                <span
                  key={t.name}
                  className="rounded-full px-3 py-1 text-xs font-medium"
                  style={{ background: tint(i).bg, color: tint(i).ink }}
                >
                  {t.name}
                </span>
              ))}
            </div>
            <span className={cn(pill.primary, "mt-8")}>
              See the hackathon
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
            </span>
          </div>
          <div className="grid grid-cols-2 content-end gap-3">
            {[
              ["Prize pool", h.prizePool.total],
              ["Tracks", String(h.tracks.length)],
              ["Network", h.chains.join(", ")],
              ["Winners", winners],
            ].map(([k, v]) => (
              <div
                key={k}
                className="rounded-2xl bg-white/[0.06] p-4 ring-1 ring-inset ring-white/10"
              >
                <div className="font-mono text-[10.5px] uppercase tracking-wider text-white/50">
                  {k}
                </div>
                <div className="mt-2 text-xl font-medium sm:text-2xl">{v}</div>
              </div>
            ))}
          </div>
        </div>
      </Link>
    </Band>
  );
}

function EventTicket({
  event: e,
  n,
  carrying,
}: {
  event: ListItem;
  n: number;
  carrying: Carry | null;
}) {
  const prize = e.prizePool.length
    ? e.prizePool.map((p) => money(p.amount, p.currency)).join(" + ")
    : "No cash prize";
  return (
    <li className="list-none">
      <Ticket
        top={`${e.host} · ${e.kind}`}
        number={String(n).padStart(3, "0")}
        className="h-full transition-transform hover:-translate-y-0.5"
        details={
          <>
            <dl className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="inline-flex items-center gap-2 text-muted-foreground">
                  <CalendarDays className="h-3.5 w-3.5" />
                  {e.phase === "upcoming" ? "Opens" : "Deadline"}
                </dt>
                <dd className="font-medium text-foreground">
                  {relative(e.phase === "upcoming" ? e.startsAt : e.deadline)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="inline-flex items-center gap-2 text-muted-foreground">
                  <Users className="h-3.5 w-3.5" /> Taking part
                </dt>
                <dd className="font-medium text-foreground">
                  {e.participants} · {e.entries} {e.entries === 1 ? "entry" : "entries"}
                </dd>
              </div>
            </dl>
            <div className="mt-auto flex gap-2 pt-5">
              <Link
                to="/hackathons/$id"
                params={{ id: e.id }}
                className={cn(pill.dark, "flex-1 py-2")}
              >
                View {e.kind} <ArrowRight className="h-4 w-4" />
              </Link>
              {carrying && e.phase === "open" && (
                <Link
                  to="/hackathons/$id/submit"
                  params={{ id: e.id }}
                  search={carrying}
                  className={cn(pill.primary, "py-2")}
                >
                  <Send className="h-3.5 w-3.5" /> Submit here
                </Link>
              )}
            </div>
          </>
        }
      >
        <PhaseChip phase={e.phase} />
        <Link
          to="/hackathons/$id"
          params={{ id: e.id }}
          className="mt-3 block text-xl font-medium tracking-tight text-foreground hover:text-primary"
        >
          {e.title}
        </Link>
        {e.tagline && (
          <p className="mt-1.5 line-clamp-2 text-sm text-muted-foreground">{e.tagline}</p>
        )}
        <div className="mt-4 text-2xl font-medium tracking-tight text-foreground">{prize}</div>
      </Ticket>
    </li>
  );
}
