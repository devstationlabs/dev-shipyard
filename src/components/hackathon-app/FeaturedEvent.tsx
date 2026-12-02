import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Globe,
  Medal,
  Rocket,
  Scale,
  Trophy,
  Users,
} from "lucide-react";
import {
  featuredPhase,
  type FeaturedHackathon,
  type FeaturedPhase,
} from "@/lib/hackathons/featured";
import { getFeaturedWinners } from "@/lib/hackathons/featured.functions";
import { consoleHref } from "@/lib/site-hosts";
import { cn } from "@/lib/utils";

// A hackathon run on its organiser's own platform, shown in full: overview,
// tracks, prizes, timeline, judging, rules, resources, FAQ. Every call to act
// (register, sign in, submit) goes to the organiser's site.

const PHASE_LABEL: Record<FeaturedPhase, { text: string; cls: string }> = {
  upcoming: { text: "Opens soon", cls: "bg-primary/15 text-primary" },
  open: { text: "Accepting submissions", cls: "bg-success/15 text-success" },
  judging: { text: "Submissions closed · Judging", cls: "bg-warning/15 text-warning" },
  ended: { text: "Ended", cls: "bg-surface-2 text-meta" },
};

const SECTIONS = [
  ["overview", "Overview"],
  ["tracks", "Tracks"],
  ["prizes", "Prizes"],
  ["timeline", "Timeline"],
  ["judging", "Judging"],
  ["rules", "Rules"],
  ["resources", "Resources"],
  ["faq", "FAQ"],
] as const;

function useNow(everyMs = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

function Section({
  id,
  title,
  icon: Icon,
  children,
}: {
  id: string;
  title: string;
  icon: typeof Trophy;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-32">
      <h2 className="flex items-center gap-2 text-xl font-bold text-foreground">
        <Icon className="h-5 w-5 text-primary" /> {title}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function FeaturedEvent({ h }: { h: FeaturedHackathon }) {
  const now = useNow();
  const phase = featuredPhase(h, now);
  const winners = useQuery({
    queryKey: ["featured-winners", h.id],
    queryFn: () => getFeaturedWinners({ data: h.id }),
    staleTime: 5 * 60_000,
  });
  const label = PHASE_LABEL[phase];
  const nextMilestone = h.timeline.find((m) => Date.parse(m.end) > now);

  return (
    <div>
      {/* Hero */}
      <div className="relative overflow-hidden border-b border-border bg-gradient-to-br from-primary/15 via-background to-background">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={cn("rounded-full px-2.5 py-1 font-semibold", label.cls)}>
              {label.text}
            </span>
            <span className="rounded-full border border-border bg-background/60 px-2.5 py-1 text-foreground">
              Organised by{" "}
              <a
                href={h.organiser.url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold hover:underline"
              >
                {h.organiser.name}
              </a>
            </span>
            <span className="rounded-full border border-border bg-background/60 px-2.5 py-1 text-meta">
              {h.edition}
            </span>
          </div>
          <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-foreground sm:text-5xl">
            {h.title}
          </h1>
          <p className="mt-3 text-lg font-semibold text-primary">{h.tagline}</p>
          <p className="mt-2 max-w-2xl text-muted-foreground">{h.summary}</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <RegisterButton h={h} phase={phase} />
            <a
              href={h.officialUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-md border border-border bg-background/60 px-5 py-2.5 text-sm font-semibold text-foreground hover:bg-surface-2"
            >
              Official site <ExternalLink className="h-4 w-4" />
            </a>
            <a
              href={h.registrationUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-md border border-border bg-background/60 px-5 py-2.5 text-sm font-semibold text-foreground hover:bg-surface-2"
            >
              Team sign-in
            </a>
            <a
              href={consoleHref("/overview")}
              className="inline-flex items-center gap-2 rounded-md border border-border bg-background/60 px-5 py-2.5 text-sm font-semibold text-foreground hover:bg-surface-2"
            >
              <Rocket className="h-4 w-4" /> Build it in DevStation
            </a>
          </div>
          <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {h.stats.map((s) => (
              <div key={s.label} className="rounded-lg border border-border bg-background/60 p-4">
                <div className="text-2xl font-bold text-foreground">{s.value}</div>
                <div className="text-xs text-meta">{s.label}</div>
              </div>
            ))}
          </div>
          <p className="mt-6 text-xs text-meta">
            Listed on DevStation Hackathons with the details from{" "}
            <a href={h.officialUrl} target="_blank" rel="noopener noreferrer" className="underline">
              {h.officialUrl.replace(/^https:\/\//, "")}
            </a>
            . Registration, submission, judging and prizes are {h.organiser.name}'s.
          </p>
        </div>
      </div>

      {/* Section nav */}
      <nav
        className="sticky top-14 z-30 border-b border-border bg-background/90 backdrop-blur"
        aria-label="Sections"
      >
        <div className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 sm:px-6">
          {SECTIONS.map(([id, text]) => (
            <a
              key={id}
              href={`#${id}`}
              className="whitespace-nowrap px-3 py-3 text-sm text-muted-foreground hover:text-foreground"
            >
              {text}
            </a>
          ))}
        </div>
      </nav>

      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-10 sm:px-6 lg:grid-cols-[1fr_300px]">
        <div className="min-w-0 space-y-14">
          <Section id="overview" title="Overview" icon={Globe}>
            <p className="text-foreground">{h.summary}</p>
            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              {[
                ["Deploy on Mainnet", "Ship a live product on QIE Mainnet, not just a prototype."],
                ["Prove real traction", "Win by showing usage, growth and measurable activity."],
                ["Milestone payouts", "50% on win, 50% on 90-day traction milestones."],
              ].map(([t, d]) => (
                <div key={t} className="rounded-lg border border-border bg-surface p-4">
                  <div className="font-semibold text-foreground">{t}</div>
                  <p className="mt-1 text-sm text-muted-foreground">{d}</p>
                </div>
              ))}
            </div>
            <h3 className="mt-8 font-semibold text-foreground">
              What every submission must include
            </h3>
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {h.requirements.map((r) => (
                <li key={r} className="flex items-start gap-2 text-sm text-foreground">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" /> {r}
                </li>
              ))}
            </ul>
          </Section>

          {winners.data && winners.data.length > 0 && (
            <Section id="winners" title="Winners" icon={Trophy}>
              <div className="grid gap-3 sm:grid-cols-3">
                {winners.data.map((w) => (
                  <div
                    key={`${w.place}-${w.project}`}
                    className="rounded-lg border border-warning/40 bg-warning/5 p-4"
                  >
                    <div className="text-xs font-semibold text-warning">{w.place}</div>
                    <div className="mt-1 font-semibold text-foreground">{w.project}</div>
                    {w.team && <div className="text-xs text-meta">{w.team}</div>}
                    {w.url && (
                      <a
                        href={w.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-flex items-center gap-1 text-xs text-primary hover:underline"
                      >
                        See it <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
              <p className="mt-2 text-xs text-meta">From {h.organiser.name}'s published results.</p>
            </Section>
          )}

          <Section id="tracks" title="Tracks" icon={Users}>
            <div className="grid gap-4 sm:grid-cols-2">
              {h.tracks.map((t) => (
                <div key={t.name} className="rounded-xl border border-border bg-surface p-5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-lg font-semibold text-foreground">
                      <span aria-hidden className="mr-2">
                        {t.emoji}
                      </span>
                      {t.name}
                    </div>
                    {t.prize && (
                      <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                        {t.prize}
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-sm text-muted-foreground">{t.description}</p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {t.examples.map((x) => (
                      <span
                        key={x}
                        className="rounded-full bg-surface-2 px-2 py-0.5 text-[10.5px] text-foreground"
                      >
                        {x}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </Section>

          <Section id="prizes" title="Prizes" icon={Medal}>
            <p className="text-sm text-muted-foreground">
              <span className="font-semibold text-foreground">{h.prizePool.total}</span> in total
              across grand prizes, category winners and special awards.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {h.grandPrizes.map((p, i) => (
                <div
                  key={p.place}
                  className={cn(
                    "rounded-xl border p-5 text-center",
                    i === 0 ? "border-warning/50 bg-warning/5" : "border-border bg-surface",
                  )}
                >
                  <div className="text-3xl" aria-hidden>
                    {["🥇", "🥈", "🥉"][i] ?? "🏅"}
                  </div>
                  <div className="mt-2 text-2xl font-bold text-foreground">{p.amount}</div>
                  <div className="text-sm text-meta">{p.place}</div>
                </div>
              ))}
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-border bg-surface p-5">
                <h3 className="font-semibold text-foreground">Category excellence</h3>
                <ul className="mt-2 space-y-1 text-sm">
                  {h.tracks.map((t) => (
                    <li key={t.name} className="flex justify-between gap-3 text-foreground">
                      <span>
                        {t.emoji} {t.name}
                      </span>
                      <span className="font-semibold">{t.prize}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-xl border border-border bg-surface p-5">
                <h3 className="font-semibold text-foreground">Special awards</h3>
                <ul className="mt-2 space-y-1 text-sm">
                  {h.specialAwards.map((a) => (
                    <li key={a.place} className="flex justify-between gap-3 text-foreground">
                      <span>{a.place}</span>
                      <span className="font-semibold">{a.amount}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <p className="mt-4 rounded-lg border border-border bg-surface-2/50 p-4 text-sm text-foreground">
              <span className="font-semibold">How prizes are paid:</span> {h.prizePool.payoutModel}
            </p>
          </Section>

          <Section id="timeline" title="Timeline" icon={CalendarDays}>
            <ol className="relative space-y-4 border-l border-border pl-6">
              {h.timeline.map((m) => {
                const done = Date.parse(m.end) < now;
                const current = nextMilestone === m;
                return (
                  <li key={m.label} className="relative">
                    <span
                      className={cn(
                        "absolute -left-[31px] top-1 h-3.5 w-3.5 rounded-full border-2",
                        done
                          ? "border-success bg-success"
                          : current
                            ? "border-primary bg-primary/30"
                            : "border-border bg-background",
                      )}
                      aria-hidden
                    />
                    <div className="flex flex-wrap items-baseline gap-x-3">
                      <span className="font-semibold text-foreground">{m.label}</span>
                      <span className="text-sm text-primary">{m.date}</span>
                      {current && (
                        <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10.5px] font-semibold text-primary">
                          Now
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground">{m.description}</p>
                  </li>
                );
              })}
            </ol>
          </Section>

          <Section id="judging" title="Judging" icon={Scale}>
            <div className="space-y-3">
              {h.judging.map((c) => (
                <div key={c.name} className="rounded-lg border border-border bg-surface p-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-semibold text-foreground">{c.name}</span>
                    <span className="font-mono text-sm font-bold text-primary">{c.weight}%</span>
                  </div>
                  <div className="mt-2 h-1.5 rounded-full bg-surface-2">
                    <div
                      className="h-1.5 rounded-full bg-primary"
                      style={{ width: `${c.weight}%` }}
                    />
                  </div>
                  <p className="mt-2 text-sm text-muted-foreground">{c.description}</p>
                </div>
              ))}
            </div>
            <p className="mt-4 text-sm text-foreground">
              <span className="font-semibold">Bonus:</span> {h.bonus}
            </p>
          </Section>

          <Section id="rules" title="Rules" icon={AlertTriangle}>
            <p className="text-sm text-muted-foreground">
              Zero tolerance for these. Every submission is reviewed for originality and effort;
              violations mean immediate disqualification with no appeal.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {h.antiAbuse.map((r) => (
                <div
                  key={r.name}
                  className="rounded-lg border border-destructive/30 bg-destructive/5 p-4"
                >
                  <div className="font-semibold text-foreground">{r.name}</div>
                  <p className="mt-1 text-sm text-muted-foreground">{r.description}</p>
                </div>
              ))}
            </div>
          </Section>

          <Section id="resources" title="Builder quickstart" icon={Rocket}>
            <ol className="space-y-3">
              {h.quickstart.map((q, i) => (
                <li
                  key={q.title}
                  className="flex gap-3 rounded-lg border border-border bg-surface p-4"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/15 font-mono text-sm font-bold text-primary">
                    {i + 1}
                  </span>
                  <div>
                    <div className="font-semibold text-foreground">{q.title}</div>
                    <p className="mt-1 text-sm text-muted-foreground">{q.body}</p>
                  </div>
                </li>
              ))}
            </ol>
            <h3 className="mt-8 font-semibold text-foreground">Build with the QIE ecosystem</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {h.ecosystem.map((e) => (
                <a
                  key={e.name}
                  href={e.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-lg border border-border bg-surface p-4 hover:border-primary/50"
                >
                  <div className="flex items-center justify-between font-semibold text-foreground">
                    {e.name} <ExternalLink className="h-3.5 w-3.5 text-meta" />
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{e.description}</p>
                </a>
              ))}
            </div>
          </Section>

          <Section id="faq" title="Frequently asked questions" icon={ChevronDown}>
            <div className="divide-y divide-border rounded-xl border border-border bg-surface">
              {h.faq.map((f) => (
                <details key={f.question} className="group p-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium text-foreground">
                    {f.question}
                    <ChevronDown className="h-4 w-4 shrink-0 text-meta transition-transform group-open:rotate-180" />
                  </summary>
                  <p className="mt-2 text-sm text-muted-foreground">{f.answer}</p>
                </details>
              ))}
            </div>
          </Section>
        </div>

        {/* Sidebar */}
        <aside className="space-y-4 lg:sticky lg:top-32 lg:self-start">
          <div className="rounded-xl border border-border bg-surface p-5">
            <div className="text-xs text-meta">Prize pool</div>
            <div className="text-3xl font-bold text-foreground">{h.prizePool.total}</div>
            <dl className="mt-4 space-y-2 text-sm">
              {[
                ["Submissions closed", "Nov 30, 23:59 CET"],
                ["Demo week", "Dec 1 – 5"],
                ["Winners", "Dec 10"],
                ["Network", h.chains.join(", ")],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="text-meta">{k}</dt>
                  <dd className="text-right font-medium text-foreground">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-5">
              <RegisterButton h={h} phase={phase} block />
            </div>
          </div>
          <div className="rounded-xl border border-border bg-surface p-5">
            <h3 className="font-semibold text-foreground">Links</h3>
            <ul className="mt-2 space-y-1.5 text-sm">
              {h.links.map((l) => (
                <li key={l.url}>
                  <a
                    href={l.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-primary hover:underline"
                  >
                    {l.label} <ExternalLink className="h-3 w-3" />
                  </a>
                </li>
              ))}
            </ul>
            {h.organiser.email && (
              <p className="mt-3 text-xs text-meta">
                Questions:{" "}
                <a href={`mailto:${h.organiser.email}`} className="text-foreground hover:underline">
                  {h.organiser.email}
                </a>
              </p>
            )}
          </div>
        </aside>
      </div>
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
  block,
}: {
  h: FeaturedHackathon;
  phase: FeaturedPhase;
  block?: boolean;
}) {
  const open = phase === "open" || phase === "upcoming";
  const base = cn(
    "inline-flex items-center justify-center gap-2 rounded-md px-5 py-2.5 text-sm font-semibold",
    block && "w-full",
  );
  if (open) {
    return (
      <a
        href={h.registrationUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(base, "bg-primary text-primary-foreground hover:bg-primary-hover")}
      >
        Register now <ExternalLink className="h-4 w-4" />
      </a>
    );
  }
  const closedOn = new Date(h.dates.submissionDeadline).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return (
    <span className={cn("flex flex-col", block ? "w-full" : "items-start")}>
      <button
        type="button"
        disabled
        aria-disabled="true"
        className={cn(base, "cursor-not-allowed bg-surface-2 text-meta")}
      >
        Registration closed
      </button>
      <span className="mt-1 text-center text-[10.5px] text-meta">
        Closed {closedOn} · registered teams sign in on {h.organiser.name}'s site
      </span>
    </span>
  );
}
