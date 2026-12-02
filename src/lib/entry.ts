// Where this browser tab entered the app, captured once when the app boots
// (imported by the root route). It tells a page opened by typing the address
// apart from the same page reached by clicking a link inside the app.

export const ENTRY_PATH: string | null =
  typeof window === "undefined" ? null : window.location.pathname;

let consumed = false;

/** True once per tab, and only when the tab was opened at `path`. */
export function enteredAt(paths: string[]): boolean {
  if (consumed || ENTRY_PATH === null) return false;
  consumed = true;
  return paths.includes(ENTRY_PATH);
}

/** Console: the tutorials are shown on a browser's first visit only. */
export const WELCOMED_KEY = "devstation.console.welcomed";
