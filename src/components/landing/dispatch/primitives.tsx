import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// Building blocks for the landing page, after the Dispatch template: mono
// section labels with a hatched rule, bevelled buttons, notched "paper"
// panels and corner tick marks. Colours are DevStation's (see .ds-landing in
// styles.css); only the shapes are borrowed.

/** "● Overview ─────────" */
export function Kicker({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-center gap-3 font-mono text-[10.5px]", className)}>
      <span className="flex shrink-0 items-center gap-2">
        <span className="h-1.5 w-1.5 rounded-full bg-current" />
        {children}
      </span>
      <span aria-hidden className="ds-hatch h-2 flex-1 opacity-20" />
    </div>
  );
}

/** A bevelled call to action. `tone="paper"` is the light block on the dark
 *  frame; `tone="ink"` the dark block on a paper panel; `tone="accent"` amber. */
export function BevelButton({
  href,
  children,
  tone = "paper",
  className,
}: {
  href: string;
  children: ReactNode;
  tone?: "paper" | "ink" | "accent";
  className?: string;
}) {
  return (
    <a
      href={href}
      className={cn(
        "ds-bevel inline-flex shrink-0 items-center whitespace-nowrap justify-center px-6 py-3 font-mono text-[10.5px] font-semibold uppercase tracking-wider transition",
        tone === "paper" && "bg-[var(--paper-3)] text-[var(--paper-ink)] hover:bg-[var(--paper-2)]",
        tone === "ink" && "bg-[var(--paper-ink)] text-[var(--paper)] hover:opacity-90",
        tone === "accent" && "bg-primary text-primary-foreground hover:bg-primary-hover",
        className,
      )}
    >
      {children}
    </a>
  );
}

/** A notched paper panel set into the dark frame. */
export function Panel({
  id,
  children,
  className,
}: {
  id?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      id={id}
      className={cn("ds-notch scroll-mt-24 bg-[var(--paper)] text-[var(--paper-ink)]", className)}
    >
      {children}
    </section>
  );
}

/** Kicker, large light headline, and a short note at the right. */
export function PanelHead({
  kicker,
  title,
  note,
}: {
  kicker: string;
  title: ReactNode;
  note?: ReactNode;
}) {
  return (
    <div className="px-6 pt-6 pb-10 sm:px-10 sm:pt-8">
      <Kicker className="text-[var(--paper-ink)]">{kicker}</Kicker>
      <div className="mt-10 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <h2 className="max-w-xl text-3xl font-normal leading-[1.15] tracking-[-0.045em] sm:text-[40px]">
          {title}
        </h2>
        {note && (
          <p className="max-w-xs text-[12.5px] leading-relaxed text-[var(--paper-muted)]">{note}</p>
        )}
      </div>
    </div>
  );
}

/** Corner tick marks around a framed block, like a viewfinder. */
export function Ticks({ className }: { className?: string }) {
  const tick = "pointer-events-none absolute h-2.5 w-2.5 border-current";
  return (
    <span aria-hidden className={cn("pointer-events-none absolute inset-0", className)}>
      <span className={cn(tick, "left-0 top-0 border-l border-t")} />
      <span className={cn(tick, "right-0 top-0 border-r border-t")} />
      <span className={cn(tick, "bottom-0 left-0 border-b border-l")} />
      <span className={cn(tick, "bottom-0 right-0 border-b border-r")} />
    </span>
  );
}
