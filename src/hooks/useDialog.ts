import { useEffect, useId, useRef } from "react";

// What every modal here needs to be usable without a mouse, in one place:
//
// - role="dialog" and aria-modal, named by its title (aria-labelledby), so a
//   screen reader says what opened;
// - focus moves into it when it opens, and Tab and Shift+Tab stay inside it;
// - Escape closes it (only the topmost one, when one opens over another);
// - focus goes back to whatever opened it when it closes.
//
// Spread `dialogProps` on the element that holds the dialog's content, and put
// `id={titleId}` on its heading.

const FOCUSABLE = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  "[contenteditable='true']",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/** The open dialogs, innermost last: only that one answers keys. */
const open: HTMLElement[] = [];

/**
 * Where Tab (or Shift+Tab) goes from position `at` among `count` focusable
 * elements, wrapping at either end. `at` is -1 when focus is on none of them
 * (on the dialog itself, say). Null when there is nothing to focus.
 */
export function wrapFocus(at: number, count: number, backwards: boolean): number | null {
  if (count === 0) return null;
  if (at < 0) return backwards ? count - 1 : 0;
  if (backwards) return at === 0 ? count - 1 : null;
  return at === count - 1 ? 0 : null;
}

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !el.hasAttribute("inert") && el.getClientRects().length > 0,
  );
}

export function useDialog<T extends HTMLElement = HTMLDivElement>({
  onClose,
  active = true,
}: {
  /** Called on Escape. Leave it out for a dialog that must be answered. */
  onClose?: () => void;
  /** For a dialog that is always mounted: whether it is showing. */
  active?: boolean;
}) {
  const ref = useRef<T | null>(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const node = ref.current;
    if (!active || !node) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    open.push(node);
    // An element inside that asked for focus (autoFocus) keeps it; otherwise
    // the dialog itself takes it, so its name is read first.
    if (!node.contains(document.activeElement)) node.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (open[open.length - 1] !== node) return;
      if (e.key === "Escape" && closeRef.current) {
        e.preventDefault();
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusables(node);
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = wrapFocus(at, items.length, e.shiftKey);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      if (next !== null) {
        e.preventDefault();
        items[next].focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      const i = open.lastIndexOf(node);
      if (i >= 0) open.splice(i, 1);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [active]);

  return {
    titleId,
    dialogProps: {
      ref,
      role: "dialog" as const,
      "aria-modal": true as const,
      "aria-labelledby": titleId,
      tabIndex: -1,
    },
  };
}
