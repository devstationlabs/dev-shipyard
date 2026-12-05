// What the Coding Agent remembers of a project's conversation.
//
// Two rules, so the agent understands the whole project however long it runs
// and however long the person is away:
//
// 1. Nothing is forgotten when the conversation grows. The newest exchanges
//    are kept exactly as they happened, tool steps included. Older ones are
//    condensed to what was asked and what was answered, and the oldest of
//    those to one line each in a digest. The first requests of a project (what
//    it is) are always kept.
//
// 2. Nothing is forgotten when the agent's machine is replaced (cleaned up
//    after a long absence, or lost). The project's conversation is saved with
//    the project, in the browser and on the account. A new machine is given
//    that conversation along with the files.

import type { ProviderMessage } from "../agent/providers/types";

/** One exchange of the saved conversation, as the person saw it. */
export interface MemoryEntry {
  role: "user" | "assistant";
  text: string;
}

/** What a browser may send with a new machine. */
export const MAX_MEMORY_ENTRIES = 600;
export const MAX_MEMORY_ENTRY_CHARS = 6_000;
export const MAX_MEMORY_CHARS = 400_000;

/** Of the whole history, the share kept exactly as it happened. */
const FULL_SHARE = 0.7;
/** Each side of a condensed exchange. */
const CONDENSED_CHARS = 2_500;
/** The digest of the oldest exchanges. */
const DIGEST_CHARS = 40_000;
/** Lines of the digest always kept from the start: what the project is. */
const DIGEST_HEAD = 30;
const DIGEST_LINE = 240;

const DIGEST_MARK = "[Earlier in this project, condensed]";
const CONDENSED_MARK = "[Earlier turn, condensed.";
const RESTORED_MARK = "[This conversation was restored from the project's saved history";

type Message = ProviderMessage;

const sizeOf = (m: Message): number =>
  m.content.length + ("toolCalls" in m && m.toolCalls ? JSON.stringify(m.toolCalls).length : 0);
const total = (ms: Message[]): number => ms.reduce((n, m) => n + sizeOf(m), 0);

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

const oneLine = (text: string, max: number): string => clip(text.replace(/\s+/g, " "), max);

/** The conversation split at each message from the person. Anything before
 *  the first such message (a cut-off tool result) is dropped. */
function exchanges(messages: Message[]): Message[][] {
  const out: Message[][] = [];
  for (const m of messages) {
    if (m.role === "user") out.push([m]);
    else if (out.length > 0) out[out.length - 1].push(m);
  }
  return out;
}

/** The files a set of tool calls touched, by their path argument. */
function touched(ex: Message[]): string[] {
  const files = new Set<string>();
  for (const m of ex) {
    if (m.role !== "assistant" || !m.toolCalls) continue;
    for (const call of m.toolCalls) {
      const path = call.input?.path ?? call.input?.file ?? call.input?.target;
      if (typeof path === "string" && path.length < 300) files.add(path);
    }
  }
  return [...files];
}

/** An exchange as the question and its final answer, its tool steps named. */
function condense(ex: Message[]): Message[] {
  const user = ex[0];
  // Already condensed (or restored): kept as it is.
  if (ex.length === 2 && ex[1].role === "assistant" && !ex[1].toolCalls) {
    if (ex[1].content.startsWith(CONDENSED_MARK) || user.content.startsWith(RESTORED_MARK)) {
      return [
        { role: "user", content: clip(user.content, CONDENSED_CHARS * 2) },
        { role: "assistant", content: clip(ex[1].content, CONDENSED_CHARS * 2) },
      ];
    }
  }
  const tools = new Map<string, number>();
  for (const m of ex) {
    if (m.role === "assistant") {
      for (const c of m.toolCalls ?? []) tools.set(c.name, (tools.get(c.name) ?? 0) + 1);
    }
  }
  const answer =
    [...ex]
      .reverse()
      .find((m) => m.role === "assistant" && m.content.trim().length > 0)
      ?.content.trim() ?? "";
  const files = touched(ex);
  const steps = [...tools].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(", ");
  const head = [
    CONDENSED_MARK,
    steps ? ` Steps: ${steps}.` : "",
    files.length
      ? ` Files: ${files.slice(0, 20).join(", ")}${files.length > 20 ? ", …" : ""}.`
      : "",
    "]",
  ].join("");
  return [
    { role: "user", content: clip(user.content, CONDENSED_CHARS) },
    {
      role: "assistant",
      content: `${head}\n${clip(answer || "(No reply was written for this turn.)", CONDENSED_CHARS)}`,
    },
  ];
}

/** One line of the digest for an exchange. */
function digestLine(ex: Message[]): string {
  const asked = oneLine(ex[0].content.replace(RESTORED_MARK, ""), DIGEST_LINE);
  const answer = [...ex]
    .reverse()
    .find((m) => m.role === "assistant" && m.content.trim().length > 0)
    ?.content.replace(/^\[Earlier turn, condensed\.[^\]]*\]\s*/, "");
  return answer ? `- Asked: ${asked} → ${oneLine(answer, DIGEST_LINE)}` : `- Asked: ${asked}`;
}

/** The lines of an existing digest exchange, or null if it is not one. */
function digestLines(ex: Message[]): string[] | null {
  if (!ex[0].content.startsWith(DIGEST_MARK)) return null;
  return ex[0].content
    .split("\n")
    .slice(1)
    .filter((l) => l.startsWith("- ") || l.startsWith("… "));
}

function digestOf(lines: string[]): Message[] {
  let kept = lines.filter((l) => !l.startsWith("… "));
  const omittedBefore = lines
    .filter((l) => l.startsWith("… "))
    .reduce((n, l) => n + (Number(/\d+/.exec(l)?.[0]) || 0), 0);
  let omitted = omittedBefore;
  // The first requests say what the project is: they stay. The middle goes
  // first, oldest of it first.
  while (kept.join("\n").length > DIGEST_CHARS && kept.length > DIGEST_HEAD + 1) {
    kept = [...kept.slice(0, DIGEST_HEAD), ...kept.slice(DIGEST_HEAD + 1)];
    omitted++;
  }
  const body = omitted
    ? [
        ...kept.slice(0, DIGEST_HEAD),
        `… ${omitted} earlier requests omitted …`,
        ...kept.slice(DIGEST_HEAD),
      ]
    : kept;
  return [
    {
      role: "user",
      content: `${DIGEST_MARK}\nWhat was asked and answered before the turns below, oldest first:\n${body.join("\n")}`,
    },
    {
      role: "assistant",
      content:
        "Noted. I have the earlier history of this project in mind and will read the files for the current state.",
    },
  ];
}

/**
 * The history to carry to the next message, within `maxChars`: recent
 * exchanges whole, older ones condensed, the oldest in a digest. Always starts
 * at a message from the person, so a tool result never arrives without its call.
 */
export function condenseHistory(messages: Message[], maxChars: number): Message[] {
  // Pictures are seen once, in the turn they came with; the history keeps a
  // note of them instead of resending them.
  const plain: Message[] = messages.map((m) =>
    m.role === "user" && m.images?.length
      ? {
          role: "user" as const,
          content: `${m.content}\n[${m.images.length} image(s) were attached to this message.]`,
        }
      : m,
  );
  const all = exchanges(plain);
  if (all.length === 0) return [];
  if (total(all.flat()) <= maxChars) return all.flat();

  // An existing digest stays the oldest part.
  let digest = digestLines(all[0]) ?? [];
  const rest = digestLines(all[0]) ? all.slice(1) : all;

  // Newest first: whole while they fit in the full share. The newest is kept
  // whole unless it alone is too large.
  const full: Message[][] = [];
  let used = 0;
  let i = rest.length - 1;
  for (; i >= 0; i--) {
    const size = total(rest[i]);
    if (used + size > maxChars * FULL_SHARE && full.length > 0) break;
    if (size > maxChars * FULL_SHARE) break;
    full.unshift(rest[i]);
    used += size;
  }

  // Then condensed, while they fit with room left for the digest.
  const condensed: Message[][] = [];
  for (; i >= 0; i--) {
    const c = condense(rest[i]);
    const size = total(c);
    if (used + size > maxChars - DIGEST_CHARS - 500) break;
    condensed.unshift(c);
    used += size;
  }

  // The rest, oldest first, as digest lines after any already there.
  digest = [...digest, ...rest.slice(0, i + 1).map(digestLine)];
  const head = digest.length ? digestOf(digest) : [];
  return [...head, ...condensed.flat(), ...full.flat()];
}

/** The saved conversation as the model reads it: a new machine's history. */
export function messagesFromMemory(memory: MemoryEntry[]): Message[] {
  const out: Message[] = [];
  for (const entry of memory) {
    const text = entry.text.trim();
    if (!text) continue;
    const last = out[out.length - 1];
    if (last && last.role === entry.role) {
      last.content = `${last.content}\n\n${text}`;
    } else {
      out.push({ role: entry.role, content: text });
    }
  }
  while (out.length > 0 && out[0].role !== "user") out.shift();
  if (out.length === 0) return [];
  if (out[out.length - 1].role === "user") {
    out.push({ role: "assistant", content: "(No reply was saved for this message.)" });
  }
  out[0] = {
    role: "user",
    content: `${RESTORED_MARK}: this project moved to a new machine with its files. Tool steps are summarised; read the files for the current state.]\n\n${out[0].content}`,
  };
  return out;
}

/** A browser's saved memory, checked: only well-formed entries, within limits. */
export function cleanMemory(raw: unknown): MemoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: MemoryEntry[] = [];
  let chars = 0;
  // Newest kept when over the limit, then put back in order.
  for (let i = raw.length - 1; i >= 0 && out.length < MAX_MEMORY_ENTRIES; i--) {
    const e = raw[i] as { role?: unknown; text?: unknown } | null;
    if (!e || (e.role !== "user" && e.role !== "assistant") || typeof e.text !== "string") continue;
    const text = e.text.slice(0, MAX_MEMORY_ENTRY_CHARS);
    if (chars + text.length > MAX_MEMORY_CHARS) break;
    chars += text.length;
    out.push({ role: e.role, text });
  }
  return out.reverse();
}

/** The parts of a saved chat turn the memory needs. */
export interface TurnLike {
  role: "user" | "assistant";
  text: string;
  changed?: string[];
  failed?: boolean;
  steps?: { tool?: string; title: string; target?: string; failed?: boolean }[];
  images?: string[];
}

/** A project's chat, as the memory a new machine is given. */
export function memoryFromTurns(turns: TurnLike[]): MemoryEntry[] {
  const out: MemoryEntry[] = [];
  for (const t of turns) {
    if (t.role === "user") {
      const pictures = t.images?.length ? `\n[${t.images.length} picture(s) were attached.]` : "";
      out.push({ role: "user", text: clip(`${t.text}${pictures}`, MAX_MEMORY_ENTRY_CHARS) });
      continue;
    }
    const steps = (t.steps ?? [])
      .slice(-25)
      .map((s) => `- ${s.title}${s.target ? ` (${s.target})` : ""}${s.failed ? " [failed]" : ""}`);
    const parts = [
      t.failed ? "[This turn did not finish.]" : "",
      t.text,
      t.changed?.length
        ? `Files changed: ${t.changed.slice(0, 30).join(", ")}${t.changed.length > 30 ? ", …" : ""}`
        : "",
      steps.length ? `Steps:\n${steps.join("\n")}` : "",
    ].filter(Boolean);
    if (parts.length) {
      out.push({ role: "assistant", text: clip(parts.join("\n\n"), MAX_MEMORY_ENTRY_CHARS) });
    }
  }
  return cleanMemory(out);
}
