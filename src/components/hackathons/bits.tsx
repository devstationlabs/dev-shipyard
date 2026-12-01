import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { Currency, Phase } from "@/lib/hackathons/model";
import { PHASE_LABEL } from "@/lib/hackathons/model";

export const inputCls =
  "w-full rounded border border-border bg-background px-3 py-2 font-mono text-xs text-foreground placeholder:text-meta focus:border-primary focus:outline-none";
export const buttonCls =
  "inline-flex items-center justify-center gap-1.5 rounded bg-primary px-3 py-2 font-mono text-xs font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-50";
export const ghostCls =
  "inline-flex items-center justify-center gap-1.5 rounded border border-border px-3 py-2 font-mono text-xs text-foreground hover:border-primary disabled:opacity-50";

const PHASE_CLS: Record<Phase, string> = {
  draft: "border-border text-meta",
  upcoming: "border-info/40 text-info",
  open: "border-success/40 text-success",
  judging: "border-warning/40 text-warning",
  ended: "border-primary/40 text-primary",
};

export function PhaseChip({ phase }: { phase: Phase }) {
  return (
    <span
      className={cn(
        "rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider",
        PHASE_CLS[phase],
      )}
    >
      {PHASE_LABEL[phase]}
    </span>
  );
}

export function money(amount: number, currency: Currency) {
  return `${amount.toLocaleString(undefined, { maximumFractionDigits: 6 })} ${currency}`;
}

export function when(ms: number) {
  return new Date(ms).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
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

export function Field({
  label,
  hint,
  group,
  children,
}: {
  label: string;
  hint?: string;
  /** Several controls (a list, checkboxes): a labelled group, not a <label>,
   *  which would send every click inside it to its first control. */
  group?: boolean;
  children: ReactNode;
}) {
  const heading = (
    <span className="block font-mono text-[11px] uppercase tracking-wider text-meta">{label}</span>
  );
  const note = hint && <span className="block font-mono text-[10px] text-meta">{hint}</span>;
  return group ? (
    <div role="group" aria-label={label} className="space-y-1">
      {heading}
      {children}
      {note}
    </div>
  ) : (
    <label className="block space-y-1">
      {heading}
      {children}
      {note}
    </label>
  );
}

export function Section({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-mono text-xs uppercase tracking-wider text-meta">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Plain text with line breaks kept: no HTML or markdown is rendered from
 *  what organisers and builders type. */
export function Prose({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
      {text}
    </p>
  );
}

/** A link typed by someone else: new tab, no referrer, not endorsed. */
export function OutLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow ugc"
      className="text-primary hover:underline"
    >
      {children}
    </a>
  );
}
