import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { copyText } from "@/lib/clipboard";

/**
 * Copy to the clipboard, and know whether it worked.
 *
 * The copy buttons here used to call navigator.clipboard.writeText without
 * waiting for it, and showed "Copied" either way: on a page without clipboard
 * permission, or over plain HTTP, nothing was copied and the button said it
 * was. For a seed phrase that is the difference between a backup and none.
 *
 * `copied` turns on only after the write succeeded, for `resetMs`; a failure
 * says so in a toast.
 */
export function useCopy(resetMs = 1500) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const copy = useCallback(
    async (text: string, opts: { sensitive?: boolean; success?: string } = {}) => {
      const ok = await copyText(text, { sensitive: opts.sensitive });
      if (!ok) return false;
      if (opts.success) toast.success(opts.success);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), resetMs);
      return true;
    },
    [resetMs],
  );
  return { copied, copy };
}
