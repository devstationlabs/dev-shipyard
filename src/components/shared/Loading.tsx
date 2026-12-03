import { cn } from "@/lib/utils";
import { LogoAnimation } from "./LogoLoader";

/**
 * DevStation's loading state, the one the explorer has always used: the
 * animated mark on its tile with a short label beside it. Use it wherever a
 * page, panel, list or card is waiting for data. Buttons keep their own small
 * spinner, since a tile would not fit inside one.
 */
export function Loading({ label = "Loading", className }: { label?: string; className?: string }) {
  return (
    <div
      role="status"
      className={cn(
        "flex items-center justify-center gap-2.5 px-4 py-10 font-mono text-xs text-meta",
        className,
      )}
    >
      <LogoAnimation size="sm" />
      {label}…
    </div>
  );
}
