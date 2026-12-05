import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Check,
  Coins,
  ExternalLink,
  Globe,
  Rocket,
  Trophy,
  Users,
} from "lucide-react";
import {
  featuredPhase,
  type FeaturedHackathon,
  type FeaturedPhase,
} from "@/lib/hackathons/featured";
import { getFeaturedWinners } from "@/lib/hackathons/featured.functions";
import { FeaturedBuilds } from "./Builds";
import { consoleHref } from "@/lib/site-hosts";
import { cn } from "@/lib/utils";
import { participantsLabel } from "@/lib/hackathons/format";
import {
  Band,
  Closing,
  Faq,
  Hero,
  HeroBadge,
  HeroMeta,
  PhaseStatus,
  SectionHead,
  Stats,
  Ticket,
} from "./summit";
import { card, pill, tint } from "./summit-styles";

// A hackathon run by its organiser (QIE), shown in full and laid out
// like an event site: hero, why, tracks, timeline, prizes, judging, rules,
// builds, resources for building on QIE, FAQ and a closing countdown. For an
// event run on the organiser's site every call to act goes there; for one
// entered here (`entry: "devstation"`) it opens the Builds tab, where teams
// add their DevStation project.

const PHASE_TEXT: Record<FeaturedPhase, string> = {
  upcoming: "Opens soon",
  open: "Accepting submissions",
  judging: "Judging now",
  ended: "Ended",
};

const ALL_SECTIONS = [
  ["about", "About"],
  ["tracks", "Tracks"],
  ["timeline", "Timeline"],
  ["prizes", "Prizes"],
  ["judging", "Judging"],
  ["builds", "Builds"],
  ["build", "Resources"],
  ["faq", "FAQ"],
] as const;

/** The sections this event has content for. */
function sectionsOf(h: FeaturedHackathon) {
  const empty: Record<string, boolean> = {
    tracks: h.tracks.length === 0,
    judging: h.judging.length === 0,
  };
  return ALL_SECTIONS.filter(([id]) => !empty[id]);
}

function useNow(everyMs = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** Dates as the organiser states them, in the organiser's time zone. */
const shortDate = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone,
  });

/** Scroll to a section. The router restores the page's scroll position after
 *  it loads, which would undo a plain #anchor jump, so sections are scrolled
 *  to here, and again once the page and its data have settled. */
function scrollToSection(id: string, smooth = true) {
  document
    .getElementById(id)
    ?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
}

export function FeaturedEvent({ h }: { h: FeaturedHackathon }) {
  const now = useNow();
  // Builds is a tab of its own; every other section lives on the overview.
  const [tab, setTab] = useState<"overview" | "builds">("overview");
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id || !/^[a-z-]+$/.test(id)) return;
    if (id === "builds") {
      setTab("builds");
      return;
    }
    const timers = [150, 700, 1600].map((ms) =>
      window.setTimeout(() => scrollToSection(id, false), ms),
    );
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []);
  const openSection = (id: string) => {
    window.history.replaceState(window.history.state, "", `#${id}`);
    if (id === "builds") {
      setTab("builds");
      // Bring the tab bar to the top, with the builds right under it.
      window.setTimeout(() => {
        const nav = document.getElementById("event-tabs");
        if (nav) window.scrollTo({ top: nav.offsetTop - 64, behavior: "smooth" });
      }, 30);
      return;
    }
    setTab("overview");
    window.setTimeout(() => scrollToSection(id), 30);
  };
  const phase = featuredPhase(h, now);
  const winners = useQuery({
    queryKey: ["featured-winners", h.id],
    queryFn: () => getFeaturedWinners({ data: h.id }),
    staleTime: 5 * 60_000,
  });
  const next = h.timeline.find((m) => Date.parse(m.end) > now);
  const year = new Date(h.dates.submissionDeadline ?? h.dates.registrationOpens).getFullYear();
  const SECTIONS = sectionsOf(h);
  const enter = () => openSection("builds");
  const ticketTop = `${h.title} · ${year}`;

  return (
    <div>
      <Hero>
        <div className="mx-auto max-w-4xl text-center">
          {h.art?.logo && (
            <img
              src={h.art.logo}
              alt={`${h.organiser.name} logo`}
              className="mx-auto mb-6 h-16 w-16 drop-shadow-[0_8px_30px_rgba(192,38,211,0.55)] sm:h-20 sm:w-20"
            />
          )}
          <PhaseStatus
            phase={phase}
            label={PHASE_TEXT[phase]}
            detail={next && phase !== "ended" ? `${next.label} · ${next.date}` : undefined}
          />
          <div className="mt-4">
            <HeroBadge>
              <span className="pl-2">
                {h.edition} · by {h.organiser.name}
              </span>
            </HeroBadge>
          </div>
          <h1 className="mt-7 text-balance text-[44.5px] font-medium leading-[1.02] tracking-[-0.03em] sm:text-7xl lg:text-[88.5px]">
            {h.title}
            <span className="mt-2 block text-[0.55em] leading-tight text-white/55">
              {h.tagline}
            </span>
          </h1>
          <p className="mx-auto mt-6 max-w-xl text-pretty text-base leading-relaxed text-white/75 sm:text-lg">
            {h.summary}
          </p>
          <div className="mt-9 flex flex-wrap justify-center gap-3">
            <RegisterButton h={h} phase={phase} onEnter={enter} />
            <a
              href={h.officialUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={pill.glass}
            >
              Official site <ExternalLink className="h-4 w-4" />
            </a>
          </div>
          <ClosedNote h={h} phase={phase} />
        </div>
        <HeroMeta
          items={[
            {
              icon: <CalendarDays />,
              text: h.dates.winnersAnnounced
                ? `${shortDate(h.dates.registrationOpens, h.timeZone)} – ${shortDate(h.dates.winnersAnnounced, h.timeZone)}, ${year}`
                : `From ${shortDate(h.dates.registrationOpens, h.timeZone)}, ${year}`,
            },
            { icon: <Globe />, text: h.chains.join(", ") },
            {
              icon: <Coins />,
              text: h.prizePool.total
                ? h.prizePool.total.includes(h.prizePool.currency)
                  ? h.prizePool.total
                  : `${h.prizePool.total} in ${h.prizePool.currency}`
                : `Prizes in ${h.prizePool.currency}`,
            },
            ...(h.tracks.length ? [{ icon: <Trophy />, text: `${h.tracks.length} tracks` }] : []),
            ...(h.participants !== undefined
              ? [{ icon: <Users />, text: participantsLabel(h.participants) }]
              : []),
          ]}
        />
      </Hero>

      <nav
        id="event-tabs"
        className="sticky top-16 z-30 border-b border-border bg-background/85 backdrop-blur-md"
        aria-label="Sections"
      >
        <div className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 py-2 sm:justify-center sm:px-6">
          {SECTIONS.map(([id, text]) => (
            <a
              key={id}
              href={`#${id}`}
              onClick={(e) => {
                e.preventDefault();
                openSection(id);
              }}
              aria-current={id === "builds" && tab === "builds" ? "page" : undefined}
              className={cn(
                "whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm transition",
                id === "builds" && tab === "builds"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:bg-surface hover:text-foreground",
              )}
            >
              {text}
            </a>
          ))}
        </div>
      </nav>

      {tab === "builds" ? (
        <Band id="builds" white className="min-h-[70vh]">
          <FeaturedBuilds h={h} />
        </Band>
      ) : (
        <>
          {winners.data && winners.data.length > 0 && (
            <Band id="winners" white>
              <SectionHead eyebrow="Winners" title="Announced by the organiser.">
                From {h.organiser.name}'s published results.
              </SectionHead>
              <div className="mt-12 grid gap-4 md:grid-cols-3">
                {winners.data.map((w, i) => (
                  <Ticket
                    key={`${w.place}-${w.project}`}
                    top={ticketTop}
                    number={String(i + 1).padStart(3, "0")}
                    dark={i === 0}
                  >
                    <div className="text-sm opacity-70">{w.place}</div>
                    <div className="mt-2 text-2xl font-medium tracking-tight">{w.project}</div>
                    {w.team && <div className="mt-1 text-sm opacity-60">{w.team}</div>}
                    {w.url && (
                      <a
                        href={w.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-4 inline-flex items-center gap-1 text-sm text-primary hover:underline"
                      >
                        See it <ArrowUpRight className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </Ticket>
                ))}
              </div>
            </Band>
          )}

          {/* About */}
          <Band id="about">
            <SectionHead eyebrow={`Why ${h.title}`} title={h.about.title}>
              {h.summary}
            </SectionHead>
            <div className="mt-14">
              <Stats items={h.stats.map((s) => ({ value: s.value, label: s.label }))} />
            </div>
            <div className="mt-14 grid gap-4 lg:grid-cols-[1fr_1.1fr]">
              <div className={cn(card, "grid divide-y divide-border")}>
                {h.about.points.map(([t, d], i) => (
                  <div key={t} className="flex gap-4 p-5">
                    <span className="font-mono text-xs text-primary">0{i + 1}</span>
                    <div>
                      <div className="text-[15.5px] font-medium text-foreground">{t}</div>
                      <p className="mt-1 text-sm text-muted-foreground">{d}</p>
                    </div>
                  </div>
                ))}
              </div>
              <div className={cn(card, "p-6")}>
                <h3 className="text-[15.5px] font-medium text-foreground">
                  What every submission must include
                </h3>
                <ul className="mt-4 grid gap-2.5 sm:grid-cols-2">
                  {h.requirements.map((r) => (
                    <li key={r} className="flex items-start gap-2.5 text-sm text-foreground">
                      <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-success/15 text-success">
                        <Check className="h-3 w-3" />
                      </span>
                      {r}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </Band>

          {/* Tracks */}
          {h.tracks.length > 0 && (
            <Band id="tracks" white>
              <SectionHead
                eyebrow={`${h.tracks.length} tracks`}
                title="Pick a lane, and build something people use."
              >
                {h.tracks.some((t) => t.prize)
                  ? "Each track has its own category prize on top of the grand prizes. "
                  : ""}
                The examples are starting points, not limits.
              </SectionHead>
              <div className="mt-12 flex flex-wrap justify-center gap-3">
                {h.tracks.map((t, i) => {
                  const c = tint(i);
                  return (
                    <div
                      key={t.name}
                      className="flex w-full flex-col rounded-2xl p-5 sm:w-[calc(50%_-_6px)] lg:w-[calc(33.333%_-_8px)]"
                      style={{ background: c.bg }}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-base"
                          style={{ background: c.ink }}
                          aria-hidden
                        >
                          {t.emoji}
                        </span>
                        <span className="font-mono text-xs" style={{ color: c.ink }}>
                          0{i + 1}
                        </span>
                      </div>
                      <h3 className="mt-6 text-lg font-medium text-foreground">{t.name}</h3>
                      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                        {t.description}
                      </p>
                      <div className="mt-4 flex flex-wrap gap-1.5">
                        {t.examples.map((x) => (
                          <span
                            key={x}
                            className="rounded-full bg-white/70 px-2.5 py-0.5 text-xs text-foreground"
                          >
                            {x}
                          </span>
                        ))}
                      </div>
                      {t.prize && (
                        <div
                          className="mt-auto flex items-center justify-between border-t pt-3 text-sm"
                          style={{ borderColor: "rgba(11,11,14,0.08)", marginTop: "1.25rem" }}
                        >
                          <span className="text-muted-foreground">Category prize</span>
                          <span className="font-mono font-medium" style={{ color: c.ink }}>
                            {t.prize}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </Band>
          )}

          {/* Timeline */}
          <Band id="timeline">
            <SectionHead
              eyebrow="Timeline"
              title={
                h.dates.winnersAnnounced
                  ? `${shortDate(h.dates.registrationOpens, h.timeZone)} to ${shortDate(h.dates.winnersAnnounced, h.timeZone)}.`
                  : `From ${shortDate(h.dates.registrationOpens, h.timeZone)}.`
              }
            >
              {h.timelineIntro}
            </SectionHead>
            <div className={cn(card, "mx-auto mt-12 max-w-4xl p-3 sm:p-4")}>
              {h.timeline.map((m, i) => {
                const done = Date.parse(m.end) < now;
                const current = next === m && phase !== "upcoming";
                const c = tint(i);
                return (
                  <div key={m.label} className="flex gap-3 py-1.5 sm:gap-5">
                    <div className="w-20 shrink-0 pt-3 text-right font-mono text-xs text-meta sm:w-32">
                      {m.date}
                    </div>
                    <div
                      className={cn(
                        "flex-1 rounded-xl px-4 py-3 transition",
                        current && "ring-2 ring-primary",
                        done && "opacity-60",
                      )}
                      style={{ background: c.bg }}
                    >
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-medium" style={{ color: c.ink }}>
                          {done ? "Done" : current ? "Happening now" : "Coming up"}
                        </span>
                        {done && <Check className="h-3.5 w-3.5" style={{ color: c.ink }} />}
                      </div>
                      <div className="mt-0.5 text-[15.5px] font-medium text-foreground">
                        {m.label}
                      </div>
                      <p className="mt-0.5 text-sm text-muted-foreground">{m.description}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </Band>

          {/* Prizes */}
          <Band id="prizes" white>
            <SectionHead
              eyebrow="Prizes"
              title={
                h.prizePool.total
                  ? `${h.prizePool.total} for the teams that ship.`
                  : `Prizes in ${h.prizePool.currency}.`
              }
            >
              {h.grandPrizes.length
                ? `Grand prizes, a prize for each track and special awards, all paid in ${h.prizePool.currency}.`
                : `${h.organiser.name} announces the prize amounts.`}
            </SectionHead>
            <div className="mt-12 grid items-stretch gap-4 md:grid-cols-3">
              {h.grandPrizes.map((p, i) => (
                <Ticket
                  key={p.place}
                  top={ticketTop}
                  number={String(i + 1).padStart(3, "0")}
                  dark={i === 0}
                  className={cn(
                    i === 0 && "md:order-2 md:-my-3",
                    i === 1 && "md:order-1",
                    i === 2 && "md:order-3",
                  )}
                  details={
                    <ul className="space-y-2 text-sm">
                      {h.prizeNotes.map((x) => (
                        <li key={x} className="flex items-center gap-2">
                          <Check
                            className={cn("h-3.5 w-3.5", i === 0 ? "text-primary" : "text-meta")}
                          />
                          <span className={i === 0 ? "text-white/85" : "text-foreground"}>{x}</span>
                        </li>
                      ))}
                    </ul>
                  }
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[15.5px] font-medium">{p.place}</span>
                    {i === 0 && (
                      <span className="rounded-full bg-primary px-2.5 py-0.5 text-[11.5px] font-semibold text-white">
                        Grand prize
                      </span>
                    )}
                  </div>
                  <div className="mt-3 text-5xl font-medium tracking-tight">
                    {p.amount.replace(/\s*[A-Z]{3,4}$/, "")}
                  </div>
                </Ticket>
              ))}
            </div>
            <div className="mt-6 grid gap-4 md:grid-cols-2">
              {h.tracks.some((t) => t.prize) && (
                <div className={cn(card, "p-6")}>
                  <h3 className="text-[15.5px] font-medium text-foreground">Track prizes</h3>
                  <ul className="mt-3 divide-y divide-border">
                    {h.tracks.map((t, i) => (
                      <li
                        key={t.name}
                        className="flex items-center justify-between gap-3 py-2.5 text-sm"
                      >
                        <span className="flex items-center gap-2.5 text-foreground">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ background: tint(i).ink }}
                          />
                          {t.name}
                        </span>
                        <span className="font-mono font-medium text-foreground">{t.prize}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className={cn(card, "p-6", !h.tracks.some((t) => t.prize) && "md:col-span-2")}>
                {h.specialAwards.length > 0 && (
                  <>
                    <h3 className="text-[15.5px] font-medium text-foreground">Special awards</h3>
                    <ul className="mt-3 divide-y divide-border">
                      {h.specialAwards.map((a) => (
                        <li
                          key={a.place}
                          className="flex items-center justify-between gap-3 py-2.5 text-sm"
                        >
                          <span className="text-foreground">{a.place}</span>
                          <span className="font-mono font-medium text-foreground">{a.amount}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                <p
                  className={cn(
                    "rounded-xl bg-surface-2 p-3.5 text-sm text-muted-foreground",
                    h.specialAwards.length > 0 && "mt-4",
                  )}
                >
                  <span className="font-medium text-foreground">How prizes are paid: </span>
                  {h.prizePool.payoutModel}
                </p>
              </div>
            </div>
          </Band>

          {/* Judging */}
          {h.judging.length > 0 && (
            <Band id="judging">
              <SectionHead eyebrow="Judging" title={`${h.judging.length} criteria, weighted.`}>
                {h.bonus}
              </SectionHead>
              <div className="mx-auto mt-12 grid max-w-5xl gap-4 lg:grid-cols-[1.3fr_1fr]">
                <div className={cn(card, "p-6")}>
                  <ul className="space-y-5">
                    {h.judging.map((c, i) => (
                      <li key={c.name}>
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="text-[15.5px] font-medium text-foreground">
                            {c.name}
                          </span>
                          <span className="font-mono text-sm text-foreground">{c.weight}%</span>
                        </div>
                        <div className="mt-2 h-2 rounded-full bg-surface-2">
                          <div
                            className="h-2 rounded-full"
                            style={{
                              width: `${(c.weight / Math.max(...h.judging.map((j) => j.weight))) * 100}%`,
                              background: tint(i).ink,
                            }}
                          />
                        </div>
                        <p className="mt-1.5 text-sm text-muted-foreground">{c.description}</p>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className={cn(card, "p-6")}>
                  <h3 className="text-[15.5px] font-medium text-foreground">
                    Disqualified on sight
                  </h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Every submission is reviewed for originality and effort. No appeal.
                  </p>
                  <ul className="mt-4 divide-y divide-border">
                    {h.antiAbuse.map((r) => (
                      <li key={r.name} className="py-3">
                        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                          <span className="h-1.5 w-1.5 rounded-full bg-danger" /> {r.name}
                        </div>
                        <p className="mt-0.5 pl-3.5 text-sm text-muted-foreground">
                          {r.description}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </Band>
          )}

          {/* Resources */}
          <Band id="build">
            <SectionHead eyebrow="Build on QIE" title="From zero to a verified contract.">
              QIE is EVM-compatible: the tools you know work, and DevStation sets it all up in the
              browser.
            </SectionHead>
            <div
              className={cn(
                "mt-12 grid gap-3 sm:grid-cols-2",
                h.quickstart.length === 5 ? "lg:grid-cols-5" : "lg:grid-cols-4",
              )}
            >
              {h.quickstart.map((q, i) => (
                <div key={q.title} className={cn(card, "p-5")}>
                  <span className="font-mono text-xs text-primary">Step 0{i + 1}</span>
                  <h3 className="mt-3 text-[15.5px] font-medium text-foreground">{q.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{q.body}</p>
                </div>
              ))}
            </div>
            <div className="mt-6 text-center">
              <a href={consoleHref("/overview")} className={pill.dark}>
                <Rocket className="h-4 w-4" /> Build it in DevStation
              </a>
            </div>

            <TierLabel>QIE ecosystem</TierLabel>
            <div className="grid gap-x-8 sm:grid-cols-2 lg:grid-cols-4">
              {h.ecosystem.map((e) => (
                <a
                  key={e.name}
                  href={e.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-start justify-between gap-3 border-b border-border py-4"
                >
                  <span>
                    <span className="block text-[15.5px] font-medium text-foreground group-hover:text-primary">
                      {e.name}
                    </span>
                    <span className="mt-0.5 block text-sm text-muted-foreground">
                      {e.description}
                    </span>
                  </span>
                  <ArrowUpRight className="mt-1 h-4 w-4 shrink-0 text-meta group-hover:text-primary" />
                </a>
              ))}
            </div>

            <TierLabel>Links</TierLabel>
            <div className="flex flex-wrap justify-center gap-2">
              {h.links.map((l) => (
                <a
                  key={l.url}
                  href={l.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-border px-3.5 py-1.5 text-sm text-foreground hover:bg-surface-2"
                >
                  {l.label} <ArrowUpRight className="h-3.5 w-3.5 text-meta" />
                </a>
              ))}
            </div>
          </Band>

          {/* FAQ */}
          <Band id="faq" white>
            <SectionHead eyebrow="FAQ" title="Questions, answered." />
            <div className="mt-10">
              <Faq items={h.faq} />
            </div>
            {h.organiser.email && (
              <p className="mt-8 text-center text-sm text-muted-foreground">
                Something else? Write to{" "}
                <a
                  href={`mailto:${h.organiser.email}`}
                  className="font-medium text-foreground hover:underline"
                >
                  {h.organiser.email}
                </a>
                .
              </p>
            )}
          </Band>

          <Closing
            eyebrow={`${h.title} · ${h.edition}`}
            title={h.tagline}
            actions={
              <>
                <RegisterButton h={h} phase={phase} onEnter={enter} />
                <a href={consoleHref("/overview")} className={pill.glass}>
                  <Rocket className="h-4 w-4" /> Build it in DevStation
                </a>
              </>
            }
            countdown={
              next ? { to: Date.parse(next.end), label: `${next.label} ends in` } : undefined
            }
          >
            {h.entry === "devstation" ? (
              <>
                Run by {h.organiser.name}; entries are made on DevStation Hackathons. Judging and
                prizes are {h.organiser.name}'s, and DevStation never sends prizes.
              </>
            ) : (
              <>
                Listed on DevStation Hackathons with the details from{" "}
                {h.officialUrl.replace(/^https:\/\//, "")}. Registration, submission, judging and
                prizes are {h.organiser.name}'s.
              </>
            )}
          </Closing>
        </>
      )}
    </div>
  );
}

function TierLabel({ children }: { children: string }) {
  return (
    <div className="mb-2 mt-14 flex items-center gap-4 text-xs text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      {children}
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

/**
 * Register for a hackathon run on its organiser's own platform: registration
 * is theirs, so while it is open the button takes you there; once the
 * organiser closes it, the button says so (with when it closed) rather than
 * sending people to a form that no longer takes them.
 */
function RegisterButton({
  h,
  phase,
  onEnter,
}: {
  h: FeaturedHackathon;
  phase: FeaturedPhase;
  onEnter: () => void;
}) {
  const open = phase === "open" || phase === "upcoming";
  // Entered here: the button opens the builds, where a project is added.
  if (h.entry === "devstation" || !h.registrationUrl) {
    if (phase === "ended" || phase === "judging") return null;
    if (phase === "upcoming") {
      return (
        <div className="flex flex-col items-start gap-1.5">
          <button
            type="button"
            disabled
            aria-disabled="true"
            title={`Registration opens ${shortDate(h.dates.registrationOpens, h.timeZone)}`}
            className={cn(pill.glass, "cursor-not-allowed opacity-60 hover:bg-white/15")}
          >
            Register
          </button>
          <span className="text-xs text-white/55">
            Opens {shortDate(h.dates.registrationOpens, h.timeZone)}
          </span>
        </div>
      );
    }
    return (
      <button type="button" onClick={onEnter} className={pill.primary}>
        Register <ArrowRight className="h-4 w-4" />
      </button>
    );
  }
  if (open) {
    return (
      <a
        href={h.registrationUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={pill.primary}
      >
        Register now <ArrowRight className="h-4 w-4" />
      </a>
    );
  }
  return (
    <button
      type="button"
      disabled
      aria-disabled="true"
      className={cn(pill.glass, "cursor-not-allowed opacity-70 hover:bg-white/15")}
    >
      Registration closed
    </button>
  );
}

/** Under the buttons once registration has closed: when, and where teams go. */
function ClosedNote({ h, phase }: { h: FeaturedHackathon; phase: FeaturedPhase }) {
  if (phase === "open" || phase === "upcoming") return null;
  if (!h.registrationUrl || !h.dates.submissionDeadline) return null;
  const closedOn = new Date(h.dates.submissionDeadline).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: h.timeZone,
  });
  return (
    <p className="mt-3 text-xs text-white/55">
      Registration closed {closedOn}. Registered teams sign in on{" "}
      <a href={h.registrationUrl} target="_blank" rel="noopener noreferrer" className="underline">
        {h.organiser.name}'s site
      </a>
      .
    </p>
  );
}
