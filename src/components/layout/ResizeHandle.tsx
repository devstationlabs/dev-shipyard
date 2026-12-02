import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

// Drag-to-resize, IDE style: the console's sidebar, the tutorials panel and
// the terminal. A size is remembered per browser (localStorage), and can be
// changed with the arrow keys or reset with a double-click.

const stored = (key: string, fallback: number, min: number, max: number) => {
  if (typeof window === "undefined") return fallback;
  try {
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
  } catch {
    return fallback;
  }
};

/** A size in pixels that a ResizeHandle changes. Starts at `initial` on the
 *  server and in the first render (so hydration matches), then takes the
 *  remembered size. */
export function useResizable(key: string, initial: number, min: number, max: number) {
  const [size, setSize] = useState(initial);
  useEffect(() => {
    setSize(stored(key, initial, min, max));
  }, [key, initial, min, max]);
  const set = useCallback(
    (next: number) => {
      const v = Math.round(Math.min(max, Math.max(min, next)));
      setSize(v);
      try {
        localStorage.setItem(key, String(v));
      } catch {
        /* private mode: the size just isn't remembered */
      }
    },
    [key, min, max],
  );
  const reset = useCallback(() => {
    setSize(initial);
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }, [key, initial]);
  return { size, set, reset, min, max };
}

/**
 * The bar you drag. `axis` "x" resizes a width (a vertical bar), "y" a height
 * (a horizontal bar). `invert` when dragging towards the start makes the
 * thing bigger (a panel docked at the bottom grows as you drag up).
 */
export function ResizeHandle({
  axis,
  size,
  onSize,
  onReset,
  min,
  max,
  invert = false,
  label,
  className,
}: {
  axis: "x" | "y";
  size: number;
  onSize: (n: number) => void;
  onReset: () => void;
  min: number;
  max: number;
  invert?: boolean;
  label: string;
  className?: string;
}) {
  const start = useRef<{ pos: number; size: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!dragging) return;
    const prev = document.body.style.cursor;
    document.body.style.cursor = axis === "x" ? "col-resize" : "row-resize";
    document.body.style.userSelect = "none";
    return () => {
      document.body.style.cursor = prev;
      document.body.style.userSelect = "";
    };
  }, [dragging, axis]);

  return (
    <div
      role="separator"
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuenow={size}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      title={`${label}. Drag to resize, double-click to reset.`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        start.current = { pos: axis === "x" ? e.clientX : e.clientY, size };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        const delta = (axis === "x" ? e.clientX : e.clientY) - start.current.pos;
        onSize(start.current.size + (invert ? -delta : delta));
      }}
      onPointerUp={(e) => {
        start.current = null;
        setDragging(false);
        (e.target as HTMLElement).releasePointerCapture?.(e.pointerId);
      }}
      onPointerCancel={() => {
        start.current = null;
        setDragging(false);
      }}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        const grow = axis === "x" ? "ArrowRight" : invert ? "ArrowUp" : "ArrowDown";
        const shrink = axis === "x" ? "ArrowLeft" : invert ? "ArrowDown" : "ArrowUp";
        if (e.key === grow) onSize(size + step);
        else if (e.key === shrink) onSize(size - step);
        else return;
        e.preventDefault();
      }}
      className={cn(
        "group relative z-30 hidden shrink-0 touch-none outline-none lg:block",
        axis === "x" ? "w-0 cursor-col-resize" : "h-0 cursor-row-resize",
        className,
      )}
    >
      {/* A wide invisible grip over a thin line that lights up. */}
      <span
        aria-hidden
        className={cn(
          "absolute",
          axis === "x" ? "inset-y-0 -left-1.5 w-3" : "inset-x-0 -top-1.5 h-3",
        )}
      />
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute bg-primary opacity-0 transition-opacity group-hover:opacity-60 group-focus-visible:opacity-100",
          axis === "x" ? "inset-y-0 -left-px w-0.5" : "inset-x-0 -top-px h-0.5",
          dragging && "opacity-100",
        )}
      />
    </div>
  );
}
