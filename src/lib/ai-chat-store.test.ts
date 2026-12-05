import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";

const store: Record<string, string> = {};
(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => store[k] ?? null,
  setItem: (k: string, v: string) => {
    store[k] = v;
  },
  removeItem: (k: string) => {
    delete store[k];
  },
};

const { useAiChatStore, markInterrupted } = await import("./ai-chat-store");

const KEY = "devstation-ai-chats-v1";
const saved = () =>
  JSON.parse(store[KEY] ?? "{}") as {
    sessions?: Array<{ id: string; messages: Array<Record<string, unknown>> }>;
  };

// The store only saves in a browser (it checks for `window`). Defined for
// this file only: other tests rely on there being no window.
const g = globalThis as { window?: unknown };
const hadWindow = "window" in g;
beforeAll(() => {
  if (!hadWindow) g.window = globalThis;
});
afterAll(() => {
  if (!hadWindow) delete g.window;
});

beforeEach(() => {
  delete store[KEY];
  useAiChatStore.setState({
    hydrated: true,
    sessions: [{ id: "s1", title: "New chat", messages: [], updatedAt: 0 }],
    activeId: "s1",
    stream: null,
  });
});

describe("AI chat store", () => {
  it("marks a reply that was still streaming at load as interrupted", () => {
    const out = markInterrupted([
      {
        id: "a",
        title: "t",
        updatedAt: 0,
        messages: [
          { role: "user", content: "hi" },
          { role: "assistant", content: "Half a rep", streaming: true },
        ],
      },
    ]);
    expect(out[0].messages[1]).toEqual({
      role: "assistant",
      content: "Half a rep",
      interrupted: true,
    });
    expect(out[0].messages[0]).toEqual({ role: "user", content: "hi" });
  });

  it("allows one reply at a time, so a remounted chat cannot send a second", () => {
    const s = useAiChatStore.getState();
    const first = s.startStream("s1");
    expect(first).not.toBeNull();
    expect(useAiChatStore.getState().startStream("s1")).toBeNull();
    useAiChatStore.getState().endStream(first!);
    expect(useAiChatStore.getState().stream).toBeNull();
  });

  it("Stop aborts the reply held in the store", () => {
    const controller = useAiChatStore.getState().startStream("s1")!;
    useAiChatStore.getState().stopStream();
    expect(controller.signal.aborted).toBe(true);
  });

  it("does not save on every streamed token, and saves when the reply ends", () => {
    const s = useAiChatStore.getState();
    const controller = s.startStream("s1")!;
    s.setSessionMessages("s1", (m) => [
      ...m,
      { role: "user", content: "hi" },
      { role: "assistant", content: "", streaming: true },
    ]);
    const before = store[KEY];
    s.setSessionMessages("s1", (m) => [...m.slice(0, -1), { ...m[m.length - 1], content: "tok" }], {
      streaming: true,
    });
    // The token is in memory but not written yet.
    expect(store[KEY]).toBe(before);
    expect(useAiChatStore.getState().sessions[0].messages[1].content).toBe("tok");

    s.endStream(controller);
    const last = saved().sessions![0].messages[1];
    expect(last.content).toBe("tok");
    expect(last.streaming).toBeUndefined();
  });
});
