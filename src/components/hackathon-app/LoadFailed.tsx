import { card, pill } from "./summit-styles";
import { cn } from "@/lib/utils";

/** A list or page that could not be loaded: says so (a failed load is not an
 *  empty list), with the reason when there is one, and a way to try again. */
export function LoadFailed({
  what,
  error,
  onRetry,
  className,
}: {
  /** What could not be loaded, e.g. "your projects". */
  what: string;
  error?: unknown;
  onRetry: () => void;
  className?: string;
}) {
  const reason = error instanceof Error && error.message ? error.message : null;
  return (
    <div className={cn(card, "p-10 text-center", className)} role="alert">
      <p className="text-[15.5px] font-medium text-foreground">Could not load {what}.</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {reason && reason !== "Could not load that." ? `${reason} ` : ""}Check your connection and
        try again.
      </p>
      <button type="button" onClick={onRetry} className={cn(pill.dark, "mt-5")}>
        Try again
      </button>
    </div>
  );
}
