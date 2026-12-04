import { useCallback, useEffect, useState } from "react";

// A size in pixels, remembered per browser (localStorage), for ResizeHandle.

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
