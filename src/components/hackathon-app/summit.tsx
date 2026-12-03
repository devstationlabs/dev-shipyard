import { useEffect, useState, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { card } from "./summit-styles";

// The hackathon app's building blocks: the look of an event site (eyebrows
// over centred headings, pill buttons, a dark gradient hero, big figures,
// pastel track cards, ticket-shaped cards and an accordion FAQ).

export function Eyebrow({ children, light }: { children: ReactNode; light?: boolean }) {
  return (
    <div
      className={cn(
        "inline-flex items-center gap-1.5 text-xs font-medium",
        light ? "text-white/80" : "text-muted-foreground",
      )}
    >
      <span className="text-primary" aria-hidden>
        ✦
      </span>
      {children}
    </div>
  );
}

export function SectionHead({
  eyebrow,
  title,
  children,
  className,
}: {
  eyebrow: string;
  title: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mx-auto max-w-2xl text-center", className)}>
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2 className="mt-3 text-balance text-3xl font-medium tracking-tight text-foreground sm:text-[40.5px] sm:leading-[1.1]">
        {title}
      </h2>
      {children && (
        <p className="mx-auto mt-4 max-w-xl text-pretty text-[15.5px] leading-relaxed text-muted-foreground">
          {children}
        </p>
      )}
    </div>
  );
}

/** A full-width band of the page. */
export function Band({
  id,
  children,
  white,
  className,
}: {
  id?: string;
  children: ReactNode;
  white?: boolean;
  className?: string;
}) {
  return (
    <section
      id={id}
      className={cn(
        "scroll-mt-28 py-16 sm:py-24",
        white ? "bg-surface" : "bg-background",
        className,
      )}
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6">{children}</div>
    </section>
  );
}

/** The dark gradient hero; the header sits over it. */
export function Hero({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <section className={cn("summit-mesh relative isolate overflow-hidden text-white", className)}>
      <div className="relative z-10 mx-auto max-w-6xl px-4 pb-10 pt-28 sm:px-6 sm:pt-36">
        {children}
      </div>
    </section>
  );
}

export function HeroBadge({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-white/10 py-1 pl-1 pr-3 text-xs text-white/90 ring-1 ring-inset ring-white/15 backdrop-blur">
      {children}
    </span>
  );
}

/** The meta strip along the bottom of a hero. */
export function HeroMeta({ items }: { items: Array<{ icon: ReactNode; text: ReactNode }> }) {
  return (
    <div className="mt-14 flex flex-wrap items-center justify-center gap-x-8 gap-y-3 border-t border-white/15 pt-6 text-sm text-white/75">
      {items.map((m, i) => (
        <span key={i} className="inline-flex items-center gap-2">
          <span className="text-white/60 [&>svg]:h-4 [&>svg]:w-4">{m.icon}</span>
          {m.text}
        </span>
      ))}
    </div>
  );
}

/** Big figures in a row, with an optional unit beside each. */
export function Stats({
  items,
}: {
  items: Array<{ value: ReactNode; unit?: string; label: string }>;
}) {
  return (
    <div className="grid grid-cols-2 gap-y-10 border-t border-border pt-12 md:grid-cols-4">
      {items.map((s) => (
        <div key={s.label} className="text-center">
          <div className="text-[34.5px] font-medium leading-none tracking-tight text-foreground sm:text-[56.5px]">
            {s.value}
            {s.unit && <span className="ml-0.5 text-xl text-muted-foreground">{s.unit}</span>}
          </div>
          <div className="mt-2 text-sm text-muted-foreground">{s.label}</div>
        </div>
      ))}
    </div>
  );
}

/** Questions that open one at a time. */
export function Faq({ items }: { items: Array<{ question: string; answer: ReactNode }> }) {
  const [open, setOpen] = useState(0);
  return (
    <div className="mx-auto max-w-2xl space-y-2.5">
      {items.map((f, i) => {
        const isOpen = open === i;
        return (
          <div key={f.question} className={cn(card, "overflow-hidden")}>
            <button
              type="button"
              onClick={() => setOpen(isOpen ? -1 : i)}
              aria-expanded={isOpen}
              className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-[15.5px] font-medium text-foreground"
            >
              {f.question}
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-foreground">
                {isOpen ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              </span>
            </button>
            <div
              className={cn(
                "grid transition-[grid-template-rows] duration-300",
                isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
              )}
            >
              <div className="overflow-hidden">
                <div className="px-5 pb-5 text-sm leading-relaxed text-muted-foreground">
                  {f.answer}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Days, hours, minutes and seconds until a time. */
export function Countdown({ to, label }: { to: number; label: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, to - (now ?? to));
  const parts: Array<[number, string]> = [
    [Math.floor(left / 86_400_000), "Days"],
    [Math.floor(left / 3_600_000) % 24, "Hours"],
    [Math.floor(left / 60_000) % 60, "Min"],
    [Math.floor(left / 1000) % 60, "Sec"],
  ];
  return (
    <div className="mt-10">
      <div className="text-xs text-white/60">{label}</div>
      <div className="mt-3 flex justify-center gap-2" role="timer" aria-live="off">
        {parts.map(([v, unit]) => (
          <div
            key={unit}
            className="w-[72px] rounded-xl bg-white/10 py-3 ring-1 ring-inset ring-white/15 backdrop-blur sm:w-20"
          >
            <div className="text-3xl font-medium tabular-nums text-white">
              {now === null ? "–" : String(v).padStart(2, "0")}
            </div>
            <div className="mt-1 font-mono text-[10.5px] uppercase tracking-widest text-white/55">
              {unit}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The closing dark band. */
export function Closing({
  eyebrow,
  title,
  children,
  actions,
  countdown,
}: {
  eyebrow: string;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  countdown?: { to: number; label: string };
}) {
  return (
    <section className="summit-mesh relative isolate overflow-hidden text-white">
      <div className="relative z-10 mx-auto max-w-3xl px-4 py-20 text-center sm:px-6 sm:py-28">
        <Eyebrow light>{eyebrow}</Eyebrow>
        <h2 className="mt-4 text-balance text-4xl font-medium tracking-tight sm:text-6xl">
          {title}
        </h2>
        {children && <p className="mx-auto mt-4 max-w-xl text-white/75">{children}</p>}
        {actions && <div className="mt-8 flex flex-wrap justify-center gap-3">{actions}</div>}
        {countdown && countdown.to > Date.now() && (
          <Countdown to={countdown.to} label={countdown.label} />
        )}
      </div>
    </section>
  );
}

/** A ticket: a mono header line, a body, a perforation, then the details. */
export function Ticket({
  top,
  number,
  dark,
  children,
  details,
  className,
}: {
  top: string;
  number: string;
  dark?: boolean;
  children: ReactNode;
  details?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn("flex flex-col rounded-2xl", dark ? "text-white shadow-xl" : card, className)}
      style={
        dark
          ? {
              background:
                "radial-gradient(120% 80% at 80% 0%, rgba(242,90,44,0.4), transparent 55%), #0b0b0e",
            }
          : undefined
      }
    >
      <div className="px-5 pt-5">
        <div
          className={cn(
            "flex justify-between font-mono text-[11px] uppercase tracking-wider",
            dark ? "text-white/55" : "text-meta",
          )}
        >
          <span className="truncate">{top}</span>
          <span className="shrink-0">No. {number}</span>
        </div>
        <div className="pb-5 pt-4">{children}</div>
      </div>
      {details && (
        <>
          <div className={cn("ticket-cut", dark && "[border-top-color:rgba(255,255,255,0.18)]")} />
          <div className="flex flex-1 flex-col px-5 pb-5 pt-4">{details}</div>
        </>
      )}
    </div>
  );
}

/** The top of an inner page: eyebrow, title, a line, and actions. */
export function PageIntro({
  eyebrow,
  title,
  children,
  actions,
}: {
  eyebrow: string;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-5 pb-8 pt-10 sm:flex-row sm:items-end sm:justify-between sm:pt-14">
      <div className="min-w-0">
        <Eyebrow>{eyebrow}</Eyebrow>
        <h1 className="mt-2 text-balance text-3xl font-medium tracking-tight text-foreground sm:text-[40.5px] sm:leading-tight">
          {title}
        </h1>
        {children && (
          <p className="mt-2 max-w-2xl text-[15.5px] leading-relaxed text-muted-foreground">
            {children}
          </p>
        )}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** The phases an event goes through (hosted events' Phase and featured
 *  hackathons' FeaturedPhase). */
export type StatusPhase = "draft" | "upcoming" | "open" | "judging" | "ended";

const PHASE_TONE: Record<StatusPhase, { ring: string; bg: string; dot: string; glow: string }> = {
  draft: { ring: "ring-white/25", bg: "from-white/10 to-white/5", dot: "bg-white/50", glow: "" },
  upcoming: {
    ring: "ring-sky-300/40",
    bg: "from-sky-500/30 to-indigo-500/20",
    dot: "bg-sky-300",
    glow: "shadow-[0_0_40px_-6px_rgba(56,189,248,0.6)]",
  },
  open: {
    ring: "ring-emerald-300/40",
    bg: "from-emerald-500/30 to-teal-500/20",
    dot: "bg-emerald-300",
    glow: "shadow-[0_0_40px_-6px_rgba(52,211,153,0.6)]",
  },
  judging: {
    ring: "ring-amber-300/50",
    bg: "from-amber-500/35 to-orange-600/25",
    dot: "bg-amber-300",
    glow: "shadow-[0_0_44px_-6px_rgba(251,191,36,0.65)]",
  },
  ended: { ring: "ring-white/25", bg: "from-white/15 to-white/5", dot: "bg-white/60", glow: "" },
};

/** An event hero's status: what is happening now, coloured by phase, with an
 *  optional detail (the next date). Used by hosted and featured events. */
export function PhaseStatus({
  phase,
  label,
  detail,
}: {
  phase: StatusPhase;
  label: string;
  detail?: string;
}) {
  const tone = PHASE_TONE[phase];
  const live = phase !== "ended" && phase !== "draft";
  return (
    <div
      role="status"
      className={cn(
        "inline-flex items-center gap-3 rounded-full bg-gradient-to-r px-5 py-2.5 ring-1 ring-inset backdrop-blur",
        tone.bg,
        tone.ring,
        tone.glow,
      )}
    >
      <span className="relative flex h-3 w-3" aria-hidden>
        {live && (
          <span
            className={cn(
              "absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 motion-reduce:animate-none",
              tone.dot,
            )}
          />
        )}
        <span className={cn("relative inline-flex h-3 w-3 rounded-full", tone.dot)} />
      </span>
      <span className="text-base font-semibold uppercase tracking-[0.14em] text-white sm:text-lg">
        {label}
      </span>
      {detail && (
        <span className="hidden border-l border-white/25 pl-3 text-sm text-white/80 sm:inline">
          {detail}
        </span>
      )}
    </div>
  );
}
