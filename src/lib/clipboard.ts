import { toast } from "sonner";

// Copies sensitive text (seed phrases, private keys) and best-effort clears
// it from the clipboard again after a short window, so it doesn't sit there
// indefinitely readable by any other app on the device that polls the
// clipboard. Best-effort only: browsers without clipboard-read permission,
// or where the user copied something else in the meantime, just skip the
// clear silently: a mitigation, not a guarantee (there is no way to force
// a genuinely reliable auto-clear from a web page).
const AUTO_CLEAR_MS = 30_000;

export async function copySensitive(value: string): Promise<void> {
  await navigator.clipboard.writeText(value);
  setTimeout(() => {
    void (async () => {
      try {
        const current = await navigator.clipboard.readText();
        if (current === value) await navigator.clipboard.writeText("");
      } catch {
        /* no read permission, or the clipboard already changed: leave it */
      }
    })();
  }, AUTO_CLEAR_MS);
}

/**
 * Copy, wait for the browser to confirm it, and say so when it did not. True
 * only when the text is on the clipboard. Used by useCopy and by the copy
 * actions that toast their own success.
 */
export async function copyText(
  value: string,
  {
    sensitive = false,
    onError = (message: string) => toast.error(message),
  }: { sensitive?: boolean; onError?: (message: string) => void } = {},
): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
    if (sensitive) await copySensitive(value);
    else await navigator.clipboard.writeText(value);
    return true;
  } catch {
    onError(
      sensitive
        ? "Could not copy. Write it down from the screen instead."
        : "Could not copy to the clipboard. Select the text and copy it by hand.",
    );
    return false;
  }
}
