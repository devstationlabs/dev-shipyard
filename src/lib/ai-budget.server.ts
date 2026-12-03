// What one AI request may ask for, and what it really cost.
//
// /api/ai spends an operator-funded provider key. Counting requests alone let
// one wallet send a megabyte of prompt with any system prompt it liked and ask
// for the model's whole output window every time, so a "request" could cost a
// thousand times another. This module bounds the request (input size, system
// prompt size, output ceiling) and measures the reply in tokens, which
// api.ai.ts charges against the daily token budgets in records/usage.server.
//
// Environment (server-only, read per request):
//   AI_MAX_TOKENS       output ceiling per reply, default 16384, at most the
//                       provider's own maximum (FORTYTWO_MAX_OUTPUT_TOKENS)
//   AI_MAX_INPUT_CHARS  system prompt + every message, default 200000

/** Fortytwo rejects any max_tokens above this for qwen/qwen3.8-27b ("must be
 *  an integer from 1 to 235929", checked live): the most one reply can be. */
export const FORTYTWO_MAX_OUTPUT_TOKENS = 235_929;
export const DEFAULT_MAX_TOKENS = 16_384;
export const DEFAULT_MAX_INPUT_CHARS = 200_000;
/** The system prompt's own ceiling. DevStation's largest (the App Builder's,
 *  with a contract's ABI and the installed plugins' notes) is well under it;
 *  a caller-written one the size of a book is not a system prompt. */
export const MAX_SYSTEM_CHARS = 64_000;
/** Messages in one request. A long chat is trimmed by the client well
 *  before this. */
export const MAX_MESSAGES = 400;

export interface AiLimits {
  maxTokens: number;
  maxInputChars: number;
  maxSystemChars: number;
}

function positiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
}

export function aiLimits(env: NodeJS.ProcessEnv = process.env): AiLimits {
  const maxTokens = Math.min(
    positiveInt(env.AI_MAX_TOKENS, DEFAULT_MAX_TOKENS),
    FORTYTWO_MAX_OUTPUT_TOKENS,
  );
  const maxInputChars = positiveInt(env.AI_MAX_INPUT_CHARS, DEFAULT_MAX_INPUT_CHARS);
  return { maxTokens, maxInputChars, maxSystemChars: Math.min(MAX_SYSTEM_CHARS, maxInputChars) };
}

/** The output ceiling for one request: what the client asked for, if it
 *  asked, never above the deployment's ceiling. */
export function clampMaxTokens(requested: unknown, limits: AiLimits): number {
  if (typeof requested !== "number" || !Number.isFinite(requested) || requested < 1) {
    return limits.maxTokens;
  }
  return Math.min(Math.floor(requested), limits.maxTokens);
}

/** The largest body worth reading: the input ceiling with room for JSON
 *  escaping, below what Netlify accepts (6 MB). */
export function maxBodyBytes(limits: AiLimits): number {
  return Math.min(5_000_000, Math.max(1_000_000, limits.maxInputChars * 3));
}

/** A token is about four characters of English or code. Only used when the
 *  provider does not report its own count. */
export function estimateTokens(chars: number): number {
  return Math.ceil(Math.max(0, chars) / 4);
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export type ChatCheck =
  | {
      ok: true;
      system: string;
      messages: ChatMessage[];
      inputChars: number;
      maxTokens: number;
    }
  | { ok: false; status: 400 | 413; message: string };

/**
 * The parts of a request body the proxy forwards, checked.
 *
 * Only user and assistant turns with text: a "system" (or "tool") message
 * smuggled into the list would be a second system prompt past the system
 * prompt's own ceiling.
 */
export function checkChatBody(body: unknown, limits: AiLimits): ChatCheck {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (b.system !== undefined && typeof b.system !== "string") {
    return { ok: false, status: 400, message: "The system prompt must be text." };
  }
  const system = (b.system as string | undefined) ?? "";
  if (!Array.isArray(b.messages) || b.messages.length === 0) {
    return { ok: false, status: 400, message: "Send at least one message." };
  }
  if (b.messages.length > MAX_MESSAGES) {
    return { ok: false, status: 413, message: "That conversation is too long. Start a new one." };
  }
  const messages: ChatMessage[] = [];
  for (const m of b.messages as unknown[]) {
    const msg = (m && typeof m === "object" ? m : {}) as Record<string, unknown>;
    if ((msg.role !== "user" && msg.role !== "assistant") || typeof msg.content !== "string") {
      return {
        ok: false,
        status: 400,
        message: "Each message must be a user or assistant turn with text.",
      };
    }
    messages.push({ role: msg.role, content: msg.content });
  }
  if (system.length > limits.maxSystemChars) {
    return {
      ok: false,
      status: 413,
      message: `The system prompt is too long (${system.length.toLocaleString("en")} characters; at most ${limits.maxSystemChars.toLocaleString("en")}).`,
    };
  }
  const inputChars = messages.reduce((n, m) => n + m.content.length, system.length);
  if (inputChars > limits.maxInputChars) {
    return {
      ok: false,
      status: 413,
      message: `That request is too large for the AI (${inputChars.toLocaleString("en")} characters; at most ${limits.maxInputChars.toLocaleString("en")}). Send fewer or smaller files.`,
    };
  }
  return {
    ok: true,
    system,
    messages,
    inputChars,
    maxTokens: clampMaxTokens(b.max_tokens, limits),
  };
}

export interface ReplyUsage {
  /** The provider's own count (prompt + completion), when it sent one. */
  reported: number | null;
  /** Characters of reply text (and reasoning) that passed through. */
  outputChars: number;
}

/** What a reply cost in tokens: the provider's figure, else an estimate from
 *  the input and what was streamed. */
export function tokensUsed(usage: ReplyUsage, inputChars: number): number {
  if (usage.reported !== null) return usage.reported;
  return estimateTokens(inputChars) + estimateTokens(usage.outputChars);
}

/** Reads one SSE `data:` payload for usage and text. */
function readChunk(data: string, into: ReplyUsage): void {
  if (!data || data === "[DONE]") return;
  let chunk: {
    usage?: { total_tokens?: unknown; prompt_tokens?: unknown; completion_tokens?: unknown };
    choices?: Array<{
      delta?: { content?: unknown; reasoning?: unknown; reasoning_content?: unknown };
    }>;
  };
  try {
    chunk = JSON.parse(data);
  } catch {
    return;
  }
  const u = chunk?.usage;
  if (u && typeof u === "object") {
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
    const total = num(u.total_tokens);
    const prompt = num(u.prompt_tokens);
    const completion = num(u.completion_tokens);
    const reported =
      total ?? (prompt !== null || completion !== null ? (prompt ?? 0) + (completion ?? 0) : null);
    if (reported !== null) into.reported = reported;
  }
  for (const choice of chunk?.choices ?? []) {
    const d = choice?.delta;
    for (const part of [d?.content, d?.reasoning, d?.reasoning_content]) {
      if (typeof part === "string") into.outputChars += part.length;
    }
  }
}

/**
 * The provider's stream, passed through byte for byte, with the reply's
 * usage measured on the way. `onEnd` runs exactly once: when the stream ends,
 * fails, or the client goes away (cancel), with whatever was seen by then.
 * It is awaited before the stream closes, so a serverless function is not
 * frozen with the charge unwritten.
 */
export function meterStream(
  body: ReadableStream<Uint8Array>,
  onEnd: (usage: ReplyUsage) => void | Promise<void>,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const usage: ReplyUsage = { reported: null, outputChars: 0 };
  let buffer = "";
  let ended = false;
  const scan = (final: boolean) => {
    let nl: number;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).replace(/\r$/, "");
      buffer = buffer.slice(nl + 1);
      if (line.startsWith("data:")) readChunk(line.slice(5).trim(), usage);
    }
    if (final && buffer.startsWith("data:")) readChunk(buffer.slice(5).trim(), usage);
    // A line can only be so long; a provider that never sends a newline
    // must not grow this without bound.
    if (buffer.length > 1_000_000) buffer = "";
  };
  const finish = async () => {
    if (ended) return;
    ended = true;
    try {
      buffer += decoder.decode();
      scan(true);
    } catch {
      /* measuring must never break the stream */
    }
    try {
      await onEnd(usage);
    } catch (err) {
      console.error("[devstation] AI usage could not be recorded:", err);
    }
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      let chunk: Awaited<ReturnType<typeof reader.read>>;
      try {
        chunk = await reader.read();
      } catch (err) {
        await finish();
        controller.error(err);
        return;
      }
      if (chunk.done) {
        await finish();
        controller.close();
        return;
      }
      controller.enqueue(chunk.value);
      try {
        buffer += decoder.decode(chunk.value, { stream: true });
        scan(false);
      } catch {
        /* measuring must never break the stream */
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => undefined);
      await finish();
    },
  });
}
