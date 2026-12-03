import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useBurner } from "@/lib/burner/store";
import {
  DEFAULT_UNLOCK_MS,
  UNLOCK_OPTIONS,
  getUnlockMs,
  setUnlockMs,
  touchBurnerSession,
} from "@/lib/burner/session";

/** How long the in-app wallet stays unlocked without activity.
 *
 *  This is the window in which an unattended tab can still spend, so the
 *  trade-off is stated rather than buried: longer is more convenient and
 *  strictly less safe. */
export function UnlockWindow() {
  const [ms, setMs] = useState<number>(DEFAULT_UNLOCK_MS);
  const exists = useBurner((s) => s.exists);
  useEffect(() => setMs(getUnlockMs()), []);
  if (!exists) return null;
  return (
    <div className="mt-4 border-t border-border pt-4">
      <div className="mb-1 font-mono text-[10.5px] uppercase tracking-wider text-meta">
        Keep wallet unlocked for
      </div>
      <select
        value={ms}
        onChange={(e) => {
          const next = Number(e.target.value);
          setUnlockMs(next);
          setMs(next);
          // Move the live session onto the new window straight away, so the
          // choice applies without locking and unlocking again.
          touchBurnerSession();
          toast.success("Unlock window updated");
        }}
        className="max-w-xs rounded border border-border bg-background px-2 py-1 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
      >
        {UNLOCK_OPTIONS.map((o) => (
          <option key={o.ms} value={o.ms}>
            {o.label}
          </option>
        ))}
      </select>
      <p
        className="mt-1 font-mono text-[10.5px] text-meta"
        title="Until then, anyone at this browser can use the unlocked wallet."
      >
        Anyone at this browser can use it while unlocked
      </p>
    </div>
  );
}
