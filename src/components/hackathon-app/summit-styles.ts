// Shared class names and tints for the hackathon app's event-site look.

/** Pill buttons. */
export const pill = {
  primary:
    "inline-flex items-center justify-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground shadow-[0_6px_20px_-6px_rgba(242,90,44,0.6)] transition hover:bg-primary-hover",
  dark: "inline-flex items-center justify-center gap-2 rounded-full bg-foreground px-5 py-2.5 text-sm font-semibold text-background transition hover:opacity-90",
  light:
    "inline-flex items-center justify-center gap-2 rounded-full border border-border bg-surface px-5 py-2.5 text-sm font-semibold text-foreground shadow-sm transition hover:bg-surface-2",
  glass:
    "inline-flex items-center justify-center gap-2 rounded-full bg-white/15 px-5 py-2.5 text-sm font-semibold text-white ring-1 ring-inset ring-white/20 backdrop-blur transition hover:bg-white/25",
};

/** A white rounded card with a soft shadow. */
export const card =
  "rounded-2xl bg-surface shadow-[0_1px_2px_rgba(11,11,14,0.04),0_8px_24px_-12px_rgba(11,11,14,0.12)] ring-1 ring-border/70";

/** Track tints in fixed order: background and ink. */
export const TINTS = [1, 2, 3, 4, 5].map((i) => ({
  bg: `var(--tint-${i})`,
  ink: `var(--tint-${i}-ink)`,
}));
export const tint = (i: number) => TINTS[i % TINTS.length];
