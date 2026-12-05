import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

// Form drafts that survive leaving the page and a full reload.
//
// useDraft(key, initial) works like useState, but the value is also kept in
// localStorage under `devstation-draft-v1:<key>`. Saves are debounced, and the
// pending save is written straight away when the component unmounts or the
// tab is closed or reloaded (`pagehide`), so the last keystrokes are kept.
//
// SSR-safe in the same way as workspace-store and ai-chat-store: the first
// render uses `initial` (matching the server HTML) and the stored draft is
// read in a mount effect. A null key turns saving off, for forms that are not
// ready yet (an id still loading, say).
//
// A value equal to `initial` removes the stored draft rather than writing it,
// so opening a form and leaving it untouched leaves nothing behind.

export const DRAFT_PREFIX = "devstation-draft-v1:";
const SAVE_DELAY_MS = 400;

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage(): DraftStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Some privacy modes throw on the mere access.
    return null;
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Read a stored draft. Returns undefined when there is none or it does not
 *  parse. Object drafts are laid over `initial`, so a field added to the form
 *  after the draft was saved still gets its default. */
export function readDraft<T>(storage: DraftStorage | null, key: string, initial: T): T | undefined {
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(DRAFT_PREFIX + key);
    if (raw == null) return undefined;
    const parsed = JSON.parse(raw) as unknown;
    if (isPlainObject(initial)) {
      return isPlainObject(parsed) ? ({ ...initial, ...parsed } as T) : undefined;
    }
    if (parsed === null || typeof parsed !== typeof initial) return undefined;
    if (Array.isArray(initial) !== Array.isArray(parsed)) return undefined;
    return parsed as T;
  } catch {
    return undefined;
  }
}

/** Store a draft, or remove it when it equals `initial`. A full or blocked
 *  storage is ignored: the form keeps working, the draft just is not kept. */
export function writeDraft<T>(
  storage: DraftStorage | null,
  key: string,
  value: T,
  initial: T,
): void {
  if (!storage) return;
  try {
    const json = JSON.stringify(value);
    if (json === JSON.stringify(initial)) storage.removeItem(DRAFT_PREFIX + key);
    else storage.setItem(DRAFT_PREFIX + key, json);
  } catch {
    /* quota or blocked storage */
  }
}

export function clearDraft(storage: DraftStorage | null, key: string): void {
  if (!storage) return;
  try {
    storage.removeItem(DRAFT_PREFIX + key);
  } catch {
    /* blocked storage */
  }
}

/** Whether a draft is stored for `key`. For forms that fill themselves from
 *  the server and should not overwrite a draft the user was working on. */
export function hasDraft(key: string | null): boolean {
  if (!key) return false;
  try {
    return browserStorage()?.getItem(DRAFT_PREFIX + key) != null;
  } catch {
    return false;
  }
}

export interface DraftOptions<T> {
  /** Shape the value before it is stored, to leave out what is too big or
   *  cannot be saved. The in-memory value is not changed. */
  toStored?: (value: T) => T;
}

/**
 * useState that is also saved as a draft. Returns [value, setValue, clear].
 * `clear()` deletes the stored draft and drops a pending save, but leaves the
 * value on screen as it is: call it after a successful submit (a form that
 * stays open resets its own fields; that reset just stores nothing).
 */
export function useDraft<T>(
  key: string | null,
  initial: T,
  options?: DraftOptions<T>,
): [T, Dispatch<SetStateAction<T>>, () => void] {
  const [value, setValue] = useState<T>(initial);
  // The first `initial` is the reference: callers often pass a fresh object
  // literal on every render.
  const initialRef = useRef(initial);
  const toStoredRef = useRef(options?.toStored);
  toStoredRef.current = options?.toStored;
  // The last key whose draft was read, to tell a first load (keep what is on
  // screen when nothing is stored) from a switch to another draft (reset).
  const prevKey = useRef<string | null>(null);
  // The key whose draft has been read into `value`. Saving waits for it, so
  // the initial value never overwrites a stored draft before it is read. State
  // rather than a ref: the save effect must see the old value during the
  // commit that reads the draft (and in React's double-run of mount effects).
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const pending = useRef<{ key: string; value: T } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const p = pending.current;
    pending.current = null;
    if (!p) return;
    const toStored = toStoredRef.current;
    writeDraft(browserStorage(), p.key, toStored ? toStored(p.value) : p.value, initialRef.current);
  }, []);

  // Read the draft for this key (and write out the previous key's last edit).
  useEffect(() => {
    flush();
    if (!key) {
      setLoadedKey(null);
      return;
    }
    const stored = readDraft(browserStorage(), key, initialRef.current);
    if (stored !== undefined) setValue(stored);
    else if (prevKey.current !== null && prevKey.current !== key) setValue(initialRef.current);
    prevKey.current = key;
    setLoadedKey(key);
  }, [key, flush]);

  // Schedule a save after each change.
  useEffect(() => {
    if (!key || loadedKey !== key) return;
    pending.current = { key, value };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_DELAY_MS);
  }, [key, loadedKey, value, flush]);

  // Write the pending save when the page goes away or the form unmounts.
  useEffect(() => {
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);

  const clear = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    pending.current = null;
    if (key) clearDraft(browserStorage(), key);
  }, [key]);

  return [value, setValue, clear];
}

/** A setter for one field of an object draft, with the same signature as a
 *  useState setter, so forms that had one useState per field keep their
 *  `setName(...)` calls. */
export function fieldSetter<T extends object, K extends keyof T>(
  set: Dispatch<SetStateAction<T>>,
  field: K,
): Dispatch<SetStateAction<T[K]>> {
  return (next) =>
    set((draft) => ({
      ...draft,
      [field]: typeof next === "function" ? (next as (prev: T[K]) => T[K])(draft[field]) : next,
    }));
}
