import { Droplets, Loader2 } from "lucide-react";
import { useTestnetDrip } from "@/hooks/useTestnetDrip";
import { cn } from "@/lib/utils";

// "Get 1 test QIE": free gas on QIE Testnet, when someone asks for it
// (see hooks/useTestnetDrip.ts). Renders nothing when the wallet has enough.

export function TestnetDripButton({
  className,
  compact,
}: {
  className?: string;
  /** Smaller, for the sidebar. */
  compact?: boolean;
}) {
  const { needed, busy, request } = useTestnetDrip();
  if (!needed) return null;
  return (
    <button
      type="button"
      onClick={() => void request()}
      disabled={busy}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded border border-primary/50 bg-primary/10 font-mono font-semibold text-primary transition hover:bg-primary/20 disabled:cursor-wait disabled:opacity-60",
        compact ? "px-2 py-1 text-[10px]" : "px-3 py-1.5 text-[10.5px]",
        className,
      )}
    >
      {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Droplets className="h-3 w-3" />}
      Get 1 test QIE
    </button>
  );
}
