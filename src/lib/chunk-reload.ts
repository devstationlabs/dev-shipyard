// A tab opened before a deploy asks for code-split chunks by the names of the
// build it loaded. After the deploy those files are gone, and the next lazy
// page fails with "Failed to fetch dynamically imported module". The service
// worker keeps the previous build's chunks (public/sw.js), which covers most
// of it; when a chunk still cannot be had, the page reloads, once, onto the
// new build, rather than leaving a broken screen.
//
// Once: the time of the reload is kept in sessionStorage, and a second chunk
// error within a minute of it is left alone, so a chunk that is missing for
// some other reason cannot put the page in a reload loop.

const KEY = "devstation:chunk-reload";
const QUIET_MS = 60_000;

const CHUNK_ERROR =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

export function isChunkLoadError(reason: unknown): boolean {
  const message =
    reason instanceof Error
      ? reason.message
      : typeof reason === "string"
        ? reason
        : ((reason as { message?: unknown } | null | undefined)?.message ?? "");
  return typeof message === "string" && CHUNK_ERROR.test(message);
}

type Win = Pick<Window, "addEventListener" | "removeEventListener" | "sessionStorage"> & {
  location: Pick<Location, "reload">;
};

/** Listens for chunk-load failures; returns the function that stops it. */
export function installChunkReload(win: Win = window, now: () => number = Date.now): () => void {
  const reloadOnce = (): boolean => {
    try {
      const last = win.sessionStorage.getItem(KEY);
      if (last !== null && now() - Number(last) < QUIET_MS) return false;
      win.sessionStorage.setItem(KEY, String(now()));
    } catch {
      // No sessionStorage (private mode, blocked): no guard, so no reload.
      return false;
    }
    win.location.reload();
    return true;
  };
  // Vite's own event for a failed preload of a lazy chunk or its CSS.
  const onPreload = (e: Event) => {
    if (reloadOnce()) e.preventDefault();
  };
  const onRejection = (e: PromiseRejectionEvent) => {
    if (isChunkLoadError(e.reason) && reloadOnce()) e.preventDefault();
  };
  win.addEventListener("vite:preloadError", onPreload);
  win.addEventListener("unhandledrejection", onRejection as EventListener);
  return () => {
    win.removeEventListener("vite:preloadError", onPreload);
    win.removeEventListener("unhandledrejection", onRejection as EventListener);
  };
}
