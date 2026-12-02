import { lazy, Suspense } from "react";
import animationData from "@/assets/devstation-loader.json";
import { MARK_TILE } from "@/lib/brand/mark";
import { cn } from "@/lib/utils";
import { LogoMark } from "./Logo";

// DevStation's loading state: the mark folding together on its black tile
// (a Lottie made from the same geometry as the logo, scripts/brand-assets.ts).
// The tile keeps the white mark visible on the light theme as well.
//
// The player is loaded lazily, so it never runs during SSR and stays out of
// the first bundle; until it arrives, the still mark pulses in its place.
//
// lottie-react ships CJS only, and under some SSR loaders (Bun's dev SSR) the
// dynamic import double-wraps the default export: unwrap it defensively.
const Lottie = lazy(() =>
  import("lottie-react").then((mod) => {
    const candidate = (mod as unknown as { default?: unknown }).default;
    const component =
      typeof candidate === "function"
        ? candidate
        : ((candidate as { default?: unknown } | undefined)?.default ?? candidate);
    return { default: component as typeof import("lottie-react").default };
  }),
);

const SIZES = {
  sm: "h-7 w-7 rounded-md",
  md: "h-14 w-14 rounded-xl",
  lg: "h-36 w-36 rounded-[2rem]",
} as const;

export function LogoAnimation({ size = "md" }: { size?: keyof typeof SIZES }) {
  return (
    <span
      className={cn("relative inline-flex shrink-0 overflow-hidden", SIZES[size])}
      style={{ backgroundColor: MARK_TILE }}
      aria-hidden
    >
      <Suspense
        fallback={
          <span className="flex h-full w-full items-center justify-center p-[14%]">
            <LogoMark tone="bare" className="h-full w-full animate-pulse" />
          </span>
        }
      >
        <Lottie animationData={animationData} loop autoplay className="h-full w-full" />
      </Suspense>
    </span>
  );
}

/** A loading state: the animated mark, with an optional line under it. */
export function LogoLoader({
  label,
  size = "md",
  className,
}: {
  label?: string;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-label={label ?? "Loading"}
      className={cn("flex flex-col items-center justify-center gap-3", className)}
    >
      <LogoAnimation size={size} />
      {label && <span className="font-mono text-[10.5px] text-meta">{label}</span>}
    </div>
  );
}
