import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { Phase } from "@/lib/hackathons/model";
import { PHASE_LABEL } from "@/lib/hackathons/model";

export const inputCls =
  "w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-foreground shadow-[inset_0_1px_2px_rgba(11,11,14,0.04)] placeholder:text-meta focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15";
export const buttonCls =
  "inline-flex items-center justify-center gap-1.5 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-[0_6px_20px_-8px_rgba(242,90,44,0.6)] transition hover:bg-primary-hover disabled:opacity-50";
export const ghostCls =
  "inline-flex items-center justify-center gap-1.5 rounded-full border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground transition hover:bg-surface-2 disabled:opacity-50";

const PHASE_CLS: Record<Phase, string> = {
  draft: "bg-surface-2 text-meta",
  upcoming: "bg-info/10 text-info",
  open: "bg-success/10 text-success",
  judging: "bg-warning/10 text-warning",
  ended: "bg-primary/10 text-primary",
};
const PHASE_DOT: Record<Phase, string> = {
  draft: "bg-meta",
  upcoming: "bg-info",
  open: "bg-success animate-pulse",
  judging: "bg-warning",
  ended: "bg-primary",
};

export function PhaseChip({ phase }: { phase: Phase }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
        PHASE_CLS[phase],
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", PHASE_DOT[phase])} aria-hidden />
      {PHASE_LABEL[phase]}
    </span>
  );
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
  const heading = <span className="block text-sm font-medium text-foreground">{label}</span>;
  const note = hint && <span className="block text-xs text-meta">{hint}</span>;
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
        <h2 className="text-lg font-medium tracking-tight text-foreground">{title}</h2>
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
