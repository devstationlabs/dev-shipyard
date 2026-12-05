import { create } from "zustand";
import { toast } from "sonner";
import type { ChatMessage } from "@/lib/ai";

// Persistent, multi-session chat history for the AI assistant. Survives reload
// and is shared across the editor panel and the standalone "Code with AI" page.
//
// SSR-safe via an explicit hydrate(): the store starts empty (matching the
// server-rendered HTML) and loads from localStorage in a mount effect, so the
// first client render matches SSR and there's no hydration mismatch.

/** A chat message as kept here. `streaming` is set while a reply is being
 *  written into it; one still set when the page loads was cut off by a reload
 *  or a closed tab, and is marked `interrupted` instead. */
export interface StoredChatMessage extends ChatMessage {
  streaming?: boolean;
  interrupted?: boolean;
}

export interface ChatSession {
  id: string;
  title: string;
  messages: StoredChatMessage[];
  updatedAt: number;
}

/** The reply being streamed, if any. Kept here rather than in the chat
 *  component, so a chat that unmounts and mounts again mid-reply (leaving the
 *  page and coming back) still shows Stop and cannot send a second message. */
export interface ActiveStream {
  sessionId: string;
  controller: AbortController;
}

const STORAGE_KEY = "devstation-ai-chats-v1";
const MAX_SESSIONS = 30;
const NEW_TITLE = "New chat";
// While a reply streams, every token changes the store: save at most this
// often, and once more when the reply ends.
const STREAM_SAVE_MS = 500;

function hasWindow() {
  return typeof window !== "undefined" && typeof localStorage !== "undefined";
}

function uid(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function freshSession(): ChatSession {
  return { id: uid(), title: NEW_TITLE, messages: [], updatedAt: Date.now() };
}

function load(): { sessions: ChatSession[]; activeId: string | null } {
  if (!hasWindow()) return { sessions: [], activeId: null };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { sessions: [], activeId: null };
    const parsed = JSON.parse(raw) as { sessions?: ChatSession[]; activeId?: string | null };
    return { sessions: markInterrupted(parsed.sessions ?? []), activeId: parsed.activeId ?? null };
  } catch {
    return { sessions: [], activeId: null };
  }
}

/** A reply still marked as streaming when the page loads was cut off: no
 *  stream survives a reload. Mark it so the chat can say so. */
export function markInterrupted(sessions: ChatSession[]): ChatSession[] {
  return sessions.map((sess) =>
    sess.messages.some((m) => m.streaming)
      ? {
          ...sess,
          messages: sess.messages.map((m) => {
            if (!m.streaming) return m;
            const { streaming: _streaming, ...rest } = m;
            return { ...rest, interrupted: true };
          }),
        }
      : sess,
  );
}

// Warn (once per page load, not once per failed save) rather than silently
// swallowing quota errors, without this, chat history can stop saving with
// zero indication to the user, who reasonably assumes it's still working.
let warnedAboutPersistFailure = false;

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function persist(sessions: ChatSession[], activeId: string | null) {
  if (!hasWindow()) return;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ sessions, activeId }));
  } catch {
    if (!warnedAboutPersistFailure) {
      warnedAboutPersistFailure = true;
      toast.warning(
        "Chat history isn't saving (storage is full): this conversation won't persist.",
      );
    }
  }
}

interface ChatStore {
  hydrated: boolean;
  sessions: ChatSession[];
  activeId: string | null;
  stream: ActiveStream | null;
  hydrate: () => void;
  newSession: () => string;
  setActive: (id: string) => void;
  deleteSession: (id: string) => void;
  // Update one session's messages by id (not "active") so an in-flight stream
  // keeps writing to its own session even if the user switches away.
  // `streaming` saves on a timer instead of on every call (token updates).
  setSessionMessages: (
    id: string,
    updater: (m: StoredChatMessage[]) => StoredChatMessage[],
    opts?: { streaming?: boolean },
  ) => void;
  /** Start a reply in session `id`. Returns null if one is already running. */
  startStream: (id: string) => AbortController | null;
  /** The reply ended (done, failed or stopped): clear its streaming flag and
   *  save. */
  endStream: (controller: AbortController) => void;
  stopStream: () => void;
}

export const useAiChatStore = create<ChatStore>((set, get) => ({
  hydrated: false,
  sessions: [],
  activeId: null,
  stream: null,

  hydrate: () => {
    if (get().hydrated) return;
    const { sessions, activeId } = load();
    let next = sessions;
    let active = activeId;
    if (!next.length) {
      const s = freshSession();
      next = [s];
      active = s.id;
    } else if (!active || !next.some((s) => s.id === active)) {
      active = next[0].id;
    }
    persist(next, active);
    set({ sessions: next, activeId: active, hydrated: true });
    // Write out a save still waiting on the stream timer when the tab closes.
    window.addEventListener("pagehide", () => {
      if (saveTimer) persist(get().sessions, get().activeId);
    });
  },

  newSession: () => {
    const s = freshSession();
    const sessions = [s, ...get().sessions].slice(0, MAX_SESSIONS);
    persist(sessions, s.id);
    set({ sessions, activeId: s.id });
    return s.id;
  },

  setActive: (id) => {
    if (!get().sessions.some((s) => s.id === id)) return;
    persist(get().sessions, id);
    set({ activeId: id });
  },

  deleteSession: (id) => {
    if (get().stream?.sessionId === id) get().stream?.controller.abort();
    let remaining = get().sessions.filter((s) => s.id !== id);
    let active = get().activeId;
    if (active === id) active = remaining[0]?.id ?? null;
    if (!remaining.length) {
      const s = freshSession();
      remaining = [s];
      active = s.id;
    }
    persist(remaining, active);
    set({ sessions: remaining, activeId: active });
  },

  setSessionMessages: (id, updater, opts) => {
    const sessions = get().sessions.map((sess) => {
      if (sess.id !== id) return sess;
      const messages = updater(sess.messages);
      let title = sess.title;
      if (title === NEW_TITLE) {
        const firstUser = messages.find((m) => m.role === "user");
        if (firstUser) {
          const t = firstUser.content.replace(/\s+/g, " ").trim().slice(0, 48);
          if (t) title = t;
        }
      }
      return { ...sess, messages, title, updatedAt: Date.now() };
    });
    set({ sessions });
    if (!opts?.streaming) persist(sessions, get().activeId);
    else if (!saveTimer) {
      saveTimer = setTimeout(() => {
        saveTimer = null;
        persist(get().sessions, get().activeId);
      }, STREAM_SAVE_MS);
    }
  },

  startStream: (id) => {
    if (get().stream) return null;
    const controller = new AbortController();
    set({ stream: { sessionId: id, controller } });
    return controller;
  },

  endStream: (controller) => {
    const stream = get().stream;
    if (stream?.controller !== controller) return;
    const sessions = get().sessions.map((sess) =>
      sess.id === stream.sessionId && sess.messages.some((m) => m.streaming)
        ? {
            ...sess,
            messages: sess.messages.map((m) => {
              if (!m.streaming) return m;
              const { streaming: _streaming, ...rest } = m;
              return rest;
            }),
          }
        : sess,
    );
    persist(sessions, get().activeId);
    set({ sessions, stream: null });
  },

  stopStream: () => get().stream?.controller.abort(),
}));
