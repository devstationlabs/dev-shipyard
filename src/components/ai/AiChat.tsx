import { useEffect, useState } from "react";
import { withPluginContext } from "@/lib/plugins/store";
import { useNavigate } from "@tanstack/react-router";
import {
  Send,
  Sparkles,
  AlertTriangle,
  Copy,
  Check,
  Square,
  Settings,
  Plus,
  History,
  Trash2,
  FileCode2,
} from "lucide-react";
import { toast } from "sonner";
import { chatStream, SOLIDITY_SYSTEM_PROMPT, type ChatMessage } from "@/lib/ai";
import { useAiSettings, AI_PROVIDERS } from "@/lib/ai-settings";
import { useAiProxyStatus } from "@/hooks/useAiProxyStatus";
import { useTerminology } from "@/lib/terminology";
import { useAiChatStore, type ChatSession, type StoredChatMessage } from "@/lib/ai-chat-store";
import { useAiIntake } from "@/lib/ai-intake";
import { useEditorIntake } from "@/lib/editor-intake";
import { contractNameOf } from "@/lib/solidity-name";
import { cn } from "@/lib/utils";
import { useCopy } from "@/hooks/useCopy";
import { useDraft } from "@/hooks/useDraft";

interface Props {
  /** Optional current file the user can attach as context. */
  contextLabel?: string;
  getContext?: () => string | null;
  /** Called when the user clicks "use code" on an assistant code block. */
  onUseCode?: (code: string) => void;
  className?: string;
  placeholder?: string;
}

// Shared chat UI for the editor AI panel and the standalone "Code with AI" page.
export function AiChat({ contextLabel, getContext, onUseCode, className, placeholder }: Props) {
  const { t } = useTerminology();
  const [attachContext, setAttachContext] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  // Persistent chat sessions (restored from localStorage, shared across the
  // editor panel and the standalone page).
  const sessions = useAiChatStore((s) => s.sessions);
  const activeId = useAiChatStore((s) => s.activeId);
  const hydrate = useAiChatStore((s) => s.hydrate);
  const newSession = useAiChatStore((s) => s.newSession);
  const setActive = useAiChatStore((s) => s.setActive);
  const deleteSession = useAiChatStore((s) => s.deleteSession);
  const setSessionMessages = useAiChatStore((s) => s.setSessionMessages);
  const startStream = useAiChatStore((s) => s.startStream);
  const endStream = useAiChatStore((s) => s.endStream);
  const stop = useAiChatStore((s) => s.stopStream);
  // A reply in flight lives in the store, so it outlasts this component.
  const busy = useAiChatStore((s) => s.stream !== null);
  useEffect(() => {
    hydrate();
  }, [hydrate]);
  // What is typed but not sent yet, kept per chat.
  const [input, setInput] = useDraft(activeId ? `ai-chat:${activeId}` : null, "");

  const active = sessions.find((s) => s.id === activeId) ?? null;
  const messages = active?.messages ?? [];

  const settings = useAiSettings();
  // Every request goes through the server proxy; it reports a missing key.
  const configured = settings.proxy;

  // Send `rawText` to the model. When `attach` is set, the current file is
  // appended as context (used by the composer). Programmatic requests (the
  // editor's "Fix with AI") pass attach=false because they already embed the
  // source they care about.
  const sendMessage = async (rawText: string, attach: boolean) => {
    const text = rawText.trim();
    // The store, not `busy`: this render's value can be stale.
    if (!text || useAiChatStore.getState().stream || !configured) return;

    let userContent = text;
    if (attach && getContext) {
      const ctx = getContext();
      if (ctx && ctx.trim()) {
        userContent += `\n\n---\nCurrent contract (${contextLabel ?? "file"}):\n\`\`\`solidity\n${ctx}\n\`\`\``;
      }
    }

    // Pin all writes to one session id so an in-flight stream isn't redirected
    // if the user switches sessions mid-response.
    const sid = activeId ?? newSession();
    const controller = startStream(sid);
    if (!controller) return;
    // Only role and content go to the model, not the flags kept with them.
    const next: ChatMessage[] = [
      ...messages.map(({ role, content }) => ({ role, content })),
      { role: "user", content: userContent },
    ];
    // Show the clean user text plus an empty assistant bubble to stream into.
    setSessionMessages(sid, (m) => [
      ...m,
      { role: "user", content: text },
      { role: "assistant", content: "", streaming: true },
    ]);

    // Append a chunk to the streaming assistant message (always the last one).
    const appendToLast = (chunk: string) =>
      setSessionMessages(
        sid,
        (m) => {
          const copy = m.slice();
          const last = copy[copy.length - 1];
          copy[copy.length - 1] = { ...last, content: last.content + chunk };
          return copy;
        },
        { streaming: true },
      );

    try {
      await chatStream({
        system: withPluginContext(SOLIDITY_SYSTEM_PROMPT),
        messages: next,
        signal: controller.signal,
        onDelta: appendToLast,
      });
    } catch (e) {
      // On abort, keep whatever streamed so far. Otherwise surface the error in
      // the assistant bubble (creating text if nothing streamed yet).
      if ((e as Error).name !== "AbortError") {
        const msg = e instanceof Error ? e.message : "Request failed";
        toast.error(msg);
        setSessionMessages(sid, (m) => {
          const copy = m.slice();
          const last = copy[copy.length - 1];
          const errText = `⚠ ${msg}`;
          copy[copy.length - 1] = {
            ...last,
            content: last.content ? `${last.content}\n\n${errText}` : errText,
          };
          return copy;
        });
      }
    } finally {
      endStream(controller);
    }
  };

  const send = () => {
    const text = input.trim();
    // While a reply is running the text stays in the box instead of being lost.
    if (!text || busy) return;
    setInput("");
    void sendMessage(text, attachContext);
  };

  const handleNewChat = () => {
    stop();
    newSession();
    setHistoryOpen(false);
    setInput("");
  };

  const handlePickSession = (id: string) => {
    stop();
    setActive(id);
    setHistoryOpen(false);
  };

  // Pick up a programmatic request (e.g. editor "Fix with AI") and auto-send it.
  const pending = useAiIntake((s) => s.pending);
  const consumeIntake = useAiIntake((s) => s.consume);
  useEffect(() => {
    if (!pending || !configured || busy) return;
    const text = consumeIntake();
    if (text) void sendMessage(text, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, configured, busy]);

  // True while a request is in flight but no token has streamed yet.
  const last = messages[messages.length - 1];
  const awaitingFirstToken = busy && last?.role === "assistant" && last.content === "";

  return (
    <div className={cn("flex h-full flex-col bg-surface", className)}>
      {/* Header */}
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Sparkles className="h-4 w-4 text-primary" />
        <span className="font-mono text-xs font-semibold text-foreground">Code with AI</span>
        <span className="font-mono text-[9.5px] uppercase tracking-wider text-meta">
          {AI_PROVIDERS[settings.provider].models[0].label}
        </span>
        {!configured && (
          <span className="flex items-center gap-1 font-mono text-[10.5px] text-warning">
            <AlertTriangle className="h-3 w-3" /> not configured
          </span>
        )}
        <div className="ml-auto flex items-center gap-0.5">
          <button
            aria-label="New chat"
            onClick={handleNewChat}
            title="New chat"
            className="rounded p-1 text-meta hover:text-foreground"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            aria-label="Chat history"
            onClick={() => {
              setHistoryOpen((o) => !o);
              setSettingsOpen(false);
            }}
            title="Chat history"
            className={cn(
              "rounded p-1 text-meta hover:text-foreground",
              historyOpen && "text-primary",
            )}
          >
            <History className="h-3.5 w-3.5" />
          </button>
          <button
            aria-label="AI settings"
            onClick={() => {
              setSettingsOpen((o) => !o);
              setHistoryOpen(false);
            }}
            className={cn(
              "rounded p-1 text-meta hover:text-foreground",
              settingsOpen && "text-primary",
            )}
            title="AI settings"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
      {historyOpen && (
        <SessionsPanel
          sessions={sessions}
          activeId={activeId}
          onPick={handlePickSession}
          onDelete={deleteSession}
        />
      )}

      {/* Messages */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        {messages.length === 0 && (
          <div className="space-y-2 font-mono text-[11px] text-meta">
            {configured ? (
              <>
                <p>Ask me to write, debug, or explain a contract.</p>
                <ul className="ml-3 list-disc space-y-1">
                  <li>"Is this contract safe? What bugs do you see?"</li>
                  <li>{t('"Write an ERC-20 token with a 2% transfer fee."')}</li>
                  <li>"Why does my deploy revert?"</li>
                </ul>
              </>
            ) : (
              <div className="rounded border border-warning/40 bg-warning/10 p-2.5 text-warning">
                AI is not configured on this deployment. The operator needs to set FORTYTWO_API_KEY
                or ANTHROPIC_API_KEY on the server.
              </div>
            )}
          </div>
        )}
        {messages.map((m, i) => {
          // Hide the empty assistant bubble until the first token lands; the
          // "thinking…" indicator stands in for it.
          if (awaitingFirstToken && i === messages.length - 1) return null;
          return <Message key={i} msg={m} onUseCode={onUseCode} />;
        })}
        {awaitingFirstToken && (
          <div className="flex items-center gap-2 font-mono text-[11px] text-meta">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" /> thinking…
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="border-t border-border p-2">
        {getContext && (
          <label className="mb-1.5 flex items-center gap-1.5 font-mono text-[10.5px] text-meta">
            <input
              type="checkbox"
              checked={attachContext}
              onChange={(e) => setAttachContext(e.target.checked)}
              className="h-3 w-3"
            />
            Attach current file{contextLabel ? ` (${contextLabel})` : ""}
          </label>
        )}
        <div className="flex items-end gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            rows={2}
            disabled={!configured}
            placeholder={
              configured
                ? (placeholder ?? "Ask the AI…")
                : "AI is not configured on this deployment"
            }
            className="flex-1 resize-none rounded border border-border bg-background px-2 py-1.5 font-mono text-xs text-foreground placeholder:text-meta focus:border-primary focus:outline-none disabled:opacity-50"
          />
          {busy ? (
            <button
              aria-label="Stop"
              onClick={stop}
              className="rounded border border-border p-2 text-meta hover:text-danger"
              title="Stop"
            >
              <Square className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              aria-label="Send"
              onClick={send}
              disabled={!configured || !input.trim()}
              className="rounded bg-primary p-2 text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
              title="Send (Enter)"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// Saved-conversation list: switch or delete persisted chat sessions.
function SessionsPanel({
  sessions,
  activeId,
  onPick,
  onDelete,
}: {
  sessions: ChatSession[];
  activeId: string | null;
  onPick: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <div className="max-h-56 space-y-0.5 overflow-y-auto border-b border-border bg-background/40 p-2">
      {sessions.length === 0 ? (
        <p className="px-1 py-2 font-mono text-[10.5px] text-meta">No saved chats yet.</p>
      ) : (
        sessions.map((s) => (
          <div
            key={s.id}
            className={cn(
              "group flex items-center gap-2 rounded px-2 py-1",
              s.id === activeId ? "bg-primary/10" : "hover:bg-background",
            )}
          >
            <button
              onClick={() => onPick(s.id)}
              className="flex min-w-0 flex-1 items-baseline gap-1.5 text-left"
            >
              <span className="truncate font-mono text-[11px] text-foreground">{s.title}</span>
              <span className="shrink-0 font-mono text-[9.5px] text-meta">
                {relTime(s.updatedAt)}
              </span>
            </button>
            <button
              aria-label="Delete chat"
              onClick={() => onDelete(s.id)}
              title="Delete chat"
              className="shrink-0 text-meta opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 hover:text-danger"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        ))
      )}
    </div>
  );
}

function relTime(ts: number): string {
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

// What the assistant runs on. Fixed: Qwen3.8 27B on Fortytwo, through this
// deployment's server, so there is nothing to choose and no key to paste.
function SettingsPanel({ onClose }: { onClose: () => void }) {
  const s = useAiSettings();
  const preset = AI_PROVIDERS[s.provider];
  const model = preset.models.find((x) => x.id === s.model) ?? preset.models[0];
  const { data: proxyStatus } = useAiProxyStatus();
  const available = proxyStatus?.configured ?? false;
  const labelCls = "mb-0.5 block font-mono text-[9.5px] uppercase tracking-wider text-meta";

  return (
    <div className="space-y-2.5 border-b border-border bg-background/40 p-3">
      <div>
        <label className={labelCls}>Model</label>
        <div className="rounded border border-border bg-surface px-2 py-1 font-mono text-[11px] text-foreground">
          {model.label}
        </div>
      </div>
      <div className="rounded border border-primary/30 bg-primary/5 p-2.5 font-mono text-[10.5px] leading-relaxed text-muted-foreground">
        {available ? (
          <>
            Requests go through this app&apos;s <span className="text-primary">server</span> to the
            AI model (Claude or Qwen). No key is needed, and none is sent to your browser.
          </>
        ) : (
          <>
            AI is not configured on this deployment yet. The operator needs to set{" "}
            <span className="text-primary">FORTYTWO_API_KEY</span> or{" "}
            <span className="text-primary">ANTHROPIC_API_KEY</span> on the server.
          </>
        )}
      </div>
      <div className="flex justify-end">
        <button onClick={onClose} className="font-mono text-[10.5px] text-primary hover:underline">
          Done
        </button>
      </div>
    </div>
  );
}

function Message({
  msg,
  onUseCode,
}: {
  msg: StoredChatMessage;
  onUseCode?: (code: string) => void;
}) {
  const isUser = msg.role === "user";
  return (
    <div
      className={cn("font-mono text-[11px]", isUser ? "text-foreground" : "text-muted-foreground")}
    >
      <div className="mb-0.5 text-[9.5px] uppercase tracking-wider text-meta">
        {isUser ? "You" : "AI"}
      </div>
      <div
        className={cn(
          "rounded border p-2",
          isUser ? "border-border bg-background" : "border-primary/20 bg-primary/5",
        )}
      >
        {renderContent(msg.content, onUseCode)}
        {msg.interrupted && (
          <p className="mt-1 text-[10px] italic text-meta">Reply interrupted by a page reload.</p>
        )}
      </div>
    </div>
  );
}

// Splits assistant text into prose + fenced code blocks, with a copy / use-code
// action on each block.
function renderContent(content: string, onUseCode?: (code: string) => void) {
  const parts = content.split(/```(?:solidity|sol)?\n?/g);
  return parts.map((part, i) => {
    const isCode = i % 2 === 1;
    if (!isCode) {
      return part ? (
        <p key={i} className="whitespace-pre-wrap leading-relaxed">
          {part}
        </p>
      ) : null;
    }
    const code = part.replace(/\n```\s*$/, "").replace(/```$/, "");
    return <CodeChunk key={i} code={code} onUseCode={onUseCode} />;
  });
}

function CodeChunk({ code, onUseCode }: { code: string; onUseCode?: (code: string) => void }) {
  const { copied, copy } = useCopy(1200);
  const navigate = useNavigate();
  const setPending = useEditorIntake((s) => s.setPending);

  const openInEditor = () => {
    const name = contractNameOf(code) ?? "Contract";
    setPending(`${name}.sol`, code);
    toast.success(`Opening ${name}.sol in the Contract Editor`);
    void navigate({ to: "/launchkit/editor" });
  };

  return (
    <div className="my-1.5 overflow-hidden rounded border border-border bg-background">
      <div className="flex items-center justify-between border-b border-border px-2 py-1">
        <span className="font-mono text-[9.5px] uppercase tracking-wider text-meta">solidity</span>
        <div className="flex gap-2">
          <button
            onClick={() => void copy(code)}
            aria-label={copied ? "Code copied" : "Copy code"}
            className="flex items-center gap-1 text-[9.5px] text-meta hover:text-foreground"
          >
            {copied ? (
              <Check className="h-3 w-3 text-success" aria-hidden />
            ) : (
              <Copy className="h-3 w-3" aria-hidden />
            )}
          </button>
          <button
            onClick={openInEditor}
            className="flex items-center gap-1 text-[9.5px] text-primary hover:underline"
            title="Open in Contract Editor"
          >
            <FileCode2 className="h-3 w-3" /> editor
          </button>
          {onUseCode && (
            <button
              onClick={() => onUseCode(code)}
              className="text-[9.5px] text-primary hover:underline"
            >
              use code
            </button>
          )}
        </div>
      </div>
      <pre className="overflow-x-auto p-2 text-[10.5px] leading-relaxed text-foreground">
        {code}
      </pre>
    </div>
  );
}
