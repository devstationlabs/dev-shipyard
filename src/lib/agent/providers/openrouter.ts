import {
  EMPTY_USAGE,
  type GenerateInput,
  type ModelProvider,
  type ProviderMessage,
  type ProviderResult,
  type ProviderToolCall,
  type StopReason,
} from "./types";
import { PUBLIC_SITE_URL } from "@/lib/site-hosts";

// OpenRouter, kept because it is what the runner already has a working key for.
//
// It speaks the OpenAI-compatible shape, which differs from Anthropic's in the
// two places that matter here: a tool result IS its own `tool` role (so no
// folding is needed), and tool arguments arrive as a JSON *string* that has to
// be parsed rather than as an object.
//
// Streaming is hand-parsed because there is no vendor SDK to lean on. That is
// precisely the work the Anthropic implementation avoids by using one.

const OPENROUTER_BASE = "https://openrouter.ai/api/v1";

/**
 * The reply ceiling per request.
 *
 * It was 64,000, which is several times what an agent turn writes, and on
 * OpenRouter it is not free: the whole ceiling is held against the balance
 * before the request runs. At Opus 5's $25 per million output tokens that is
 * $1.60 held for a "Hello", which refused an account with $0.90 left. 16,000 is
 * still far more than a turn needs. DEVSTATION_MAX_TOKENS raises it.
 */
const DEFAULT_MAX_TOKENS = Number(process.env.DEVSTATION_MAX_TOKENS) || 16_000;

/** Output room for Qwen on Fortytwo, which spends much of it reasoning. */
const FORTYTWO_MAX_TOKENS = Number(process.env.FORTYTWO_MAX_TOKENS) || 32_000;

/** Below this a retry would produce a reply too short to be useful; better to
 *  say the balance is the problem. */
const MIN_RETRY_TOKENS = 1024;

/** OpenRouter's 402 says "…but can only afford 44192." Null when it does not. */
export function affordableTokens(detail: string): number | null {
  const match = /can only afford (\d+)/i.exec(detail);
  return match ? Number(match[1]) : null;
}

/** A failure a person can act on, instead of a truncated JSON dump. */
export function describeFailure(label: string, status: number, detail: string): string {
  let message = detail;
  try {
    const parsed = JSON.parse(detail) as {
      error?: { message?: string; metadata?: { raw?: string; provider_name?: string } };
    };
    if (parsed.error?.message) message = parsed.error.message;
    // OpenRouter's own message for an upstream failure is "Provider returned
    // error". The reason is in metadata.raw, and without it there is nothing
    // to act on.
    const raw = parsed.error?.metadata?.raw;
    if (raw) {
      let why = raw;
      try {
        const inner = JSON.parse(raw) as { error?: { message?: string }; message?: string };
        why = inner.error?.message ?? inner.message ?? raw;
      } catch {
        // Not JSON: the raw text is the reason.
      }
      message = `${message}: ${why}`;
    }
  } catch {
    // Not JSON: use the text as it is.
  }
  if (label === "Fortytwo" && status === 402) {
    return "Fortytwo is out of credit. Add credits at https://platform.fortytwo.network (Credits), then send the message again.";
  }
  if (label === "Fortytwo" && status === 401) {
    return "Fortytwo rejected the API key. Check FORTYTWO_API_KEY on the agent server (keys are at https://platform.fortytwo.network).";
  }
  if (status === 402 && /credit/i.test(message)) {
    return (
      `${label} is out of credit for this request. Add credit at https://openrouter.ai/settings/credits, ` +
      "or use a cheaper model: devstation config set model anthropic/claude-sonnet-5"
    );
  }
  if (status === 401)
    return `${label} rejected the API key. Run \`devstation login\` to store a new one.`;
  return `${label} request failed (${status}). ${message.slice(0, 300)}`;
}

/** Fortytwo's OpenAI-compatible API (docs.fortytwo.network). */
export const FORTYTWO_BASE = "https://api.fortytwo.network/v1";

export interface OpenAiCompatibleOptions {
  /** "openrouter" (the default) or "openai" for any other compatible server:
   *  OpenAI itself, Ollama, LM Studio, Groq, Together. Only OpenRouter gets its
   *  attribution headers and its reasoning switch, which other servers either
   *  ignore or reject. */
  name?: "openrouter" | "openai" | "fortytwo";
  /** Up to, not including, `/chat/completions`. */
  baseUrl?: string;
}

interface OpenAiToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

function stopReasonOf(raw: string | null | undefined): StopReason {
  switch (raw) {
    case "stop":
      return "end_turn";
    case "tool_calls":
      return "tool_use";
    case "length":
      return "max_tokens";
    case "content_filter":
      return "refusal";
    default:
      return "other";
  }
}

function toOpenAiMessages(system: string, messages: ProviderMessage[]) {
  const out: Record<string, unknown>[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "tool") {
      out.push({ role: "tool", tool_call_id: m.toolCallId, content: m.content });
    } else if (m.role === "user") {
      out.push({
        role: "user",
        content: m.images?.length
          ? [
              { type: "text", text: m.content },
              ...m.images.map((url) => ({ type: "image_url", image_url: { url } })),
            ]
          : m.content,
      });
    } else {
      out.push({
        role: "assistant",
        content: m.content || null,
        ...(m.toolCalls?.length
          ? {
              tool_calls: m.toolCalls.map((c) => ({
                id: c.id,
                type: "function",
                function: { name: c.name, arguments: JSON.stringify(c.input) },
              })),
            }
          : {}),
      });
    }
  }
  return out;
}

function hasImages(messages: GenerateInput["messages"]): boolean {
  return messages.some((m) => m.role === "user" && !!m.images?.length);
}

/** The conversation with its pictures taken out and said in words instead. */
export function withoutImages(messages: GenerateInput["messages"]): GenerateInput["messages"] {
  return messages.map((m) =>
    m.role === "user" && m.images?.length
      ? {
          role: "user" as const,
          content: `${m.content}\n\n[${m.images.length} picture(s) left out: this model cannot see images. Rely on the text and on what the tools report.]`,
        }
      : m,
  );
}

/** Arguments arrive as a string and models vary their escaping, so this parses
 *  rather than pattern-matches, and treats unparseable arguments as empty
 *  instead of throwing. The schema check downstream gives the model a usable
 *  error, where an exception here would just end the turn. */
/** Whether a call's arguments arrived whole (they parse as an object). */
export function completeArguments(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    return !!parsed && typeof parsed === "object" && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

function parseArguments(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export class OpenRouterProvider implements ModelProvider {
  readonly name: "openrouter" | "openai" | "fortytwo";
  readonly model: string;
  private readonly endpoint: string;

  /**
   * OpenRouter by default, and any OpenAI-compatible server when given a name
   * and an endpoint. One class, because the wire format is the same one: what
   * differs is the URL and two OpenRouter-only extras.
   */
  constructor(
    private readonly apiKey: string,
    model?: string,
    opts: OpenAiCompatibleOptions = {},
  ) {
    this.name = opts.name ?? "openrouter";
    const base = (opts.baseUrl || OPENROUTER_BASE).replace(/\/+$/, "");
    this.endpoint = `${base}/chat/completions`;
    this.model =
      model ||
      process.env.AI_MODEL ||
      (this.name === "openrouter" ? "anthropic/claude-sonnet-5" : "");
  }

  async generate(input: GenerateInput): Promise<ProviderResult> {
    const openRouter = this.name === "openrouter";
    const fortytwo = this.name === "fortytwo";
    const send = (maxTokens: number, messages = input.messages) =>
      fetch(this.endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          // A local server needs no key, and some reject an empty bearer.
          ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
          ...(openRouter ? { "HTTP-Referer": PUBLIC_SITE_URL, "X-Title": "DevStation" } : {}),
        },
        body: JSON.stringify({
          model: this.model,
          messages: toOpenAiMessages(input.system, messages),
          stream: true,
          // Without this an OpenAI-compatible stream reports no usage at all,
          // so cost stayed at zero and --budget never tripped.
          stream_options: { include_usage: true },
          max_tokens: maxTokens,
          // No sampling settings: Fortytwo refuses ones its model does not
          // list, and current Claude models reject them outright.
          ...(input.tools?.length
            ? {
                tools: input.tools.map((t) => ({
                  type: "function",
                  function: {
                    name: t.name,
                    description: t.description,
                    parameters: t.inputSchema,
                  },
                })),
              }
            : {}),
          // Reasoning deltas carry no content, and a long reasoning burst looks
          // exactly like a hang.
          ...(openRouter && process.env.AI_REASONING !== "on"
            ? { reasoning: { enabled: false } }
            : {}),
          // OpenRouter's own figure for what the call cost, so premium spend
          // is billed at the model's real price rather than a table guess.
          ...(openRouter ? { usage: { include: true } } : {}),
          // Fortytwo's Qwen reasons before every answer by default (medium);
          // keep it brief, and ask for the token count the cost meter needs.
          ...(fortytwo
            ? {
                reasoning_effort: process.env.AI_REASONING === "on" ? "medium" : "low",
                stream_options: { include_usage: true },
              }
            : {}),
        }),
        signal: input.signal,
      });

    const label = openRouter
      ? "OpenRouter"
      : fortytwo
        ? "Fortytwo"
        : `The endpoint ${this.endpoint}`;
    // Qwen on Fortytwo reasons at length before it writes (9,000 tokens of
    // thinking for a two-paragraph answer is normal), and its output is not
    // held against a balance the way OpenRouter's is: 16,000 left it cut off
    // before it wrote a line of code.
    const requested = input.maxTokens ?? (fortytwo ? FORTYTWO_MAX_TOKENS : DEFAULT_MAX_TOKENS);
    let res = await send(requested);
    // Rate limits and transient server errors are retried twice with backoff,
    // honouring Retry-After when the server sends one.
    for (
      let attempt = 0;
      attempt < 2 && [429, 500, 502, 503, 504].includes(res.status);
      attempt++
    ) {
      await res.body?.cancel().catch(() => {});
      const after = Number(res.headers.get("retry-after"));
      const waitMs =
        Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 30_000) : 1000 * 2 ** attempt;
      await new Promise((r) => setTimeout(r, waitMs));
      if (input.signal?.aborted) break;
      res = await send(requested);
    }

    // OpenRouter holds credit for the whole max_tokens before it answers. A
    // balance that easily covers the real reply can still be refused because it
    // does not cover the ceiling -- and the refusal says exactly what does fit.
    // One retry inside that, never a loop.
    if (res.status === 402 && openRouter) {
      const detail = await res.text().catch(() => "");
      const afford = affordableTokens(detail);
      if (afford !== null && afford >= MIN_RETRY_TOKENS && afford < requested) {
        res = await send(Math.floor(afford * 0.95));
      } else {
        throw new Error(describeFailure(label, res.status, detail));
      }
    }

    // Busy or briefly down: once more after the wait it asks for (bounded),
    // rather than ending a long run over one overloaded moment.
    if ([429, 500, 502, 503, 504].includes(res.status)) {
      const after = Number(res.headers.get("retry-after"));
      await res.text().catch(() => "");
      await new Promise((r) =>
        setTimeout(r, Number.isFinite(after) && after > 0 ? Math.min(after, 10) * 1000 : 2000),
      );
      if (!input.signal?.aborted) res = await send(requested);
    }

    // A model that cannot see pictures refuses a request carrying one. Once,
    // send it again with each picture replaced by a line saying so, rather
    // than ending the run over a screenshot.
    if (!res.ok && [400, 404, 415, 422].includes(res.status) && hasImages(input.messages)) {
      res = await send(requested, withoutImages(input.messages));
    }

    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => "");
      throw new Error(describeFailure(label, res.status, detail));
    }

    let text = "";
    let finish: string | null = null;
    const usage = { ...EMPTY_USAGE };
    // Accumulated by index, because arguments arrive in fragments that are only
    // valid JSON once the whole call has been delivered.
    const partial = new Map<number, OpenAiToolCall>();

    let buffer = "";
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        try {
          const chunk = JSON.parse(data) as {
            choices?: Array<{
              delta?: {
                content?: string;
                reasoning?: string | null;
                reasoning_content?: string | null;
                tool_calls?: Array<OpenAiToolCall & { index: number }>;
              };
              finish_reason?: string | null;
            }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
          };
          const choice = chunk.choices?.[0];
          const thought = choice?.delta?.reasoning ?? choice?.delta?.reasoning_content;
          if (thought) input.onThinking?.(thought.length);
          const delta = choice?.delta?.content;
          if (delta) {
            text += delta;
            input.onDelta?.(delta);
          }
          for (const call of choice?.delta?.tool_calls ?? []) {
            const existing = partial.get(call.index) ?? {
              id: call.id ?? `call_${call.index}`,
              type: "function" as const,
              function: { name: "", arguments: "" },
            };
            if (call.id) existing.id = call.id;
            if (call.function?.name) existing.function.name = call.function.name;
            if (call.function?.arguments) existing.function.arguments += call.function.arguments;
            partial.set(call.index, existing);
          }
          if (choice?.finish_reason) finish = choice.finish_reason;
          if (chunk.usage) {
            usage.inputTokens = chunk.usage.prompt_tokens ?? 0;
            usage.outputTokens = chunk.usage.completion_tokens ?? 0;
            if (typeof chunk.usage.cost === "number") usage.costUsd = chunk.usage.cost;
          }
        } catch {
          /* keep-alive comments and partial frames are normal */
        }
      }
    }

    const cutOff = finish === "length";
    const toolCalls: ProviderToolCall[] = [...partial.entries()]
      .sort((a, b) => a[0] - b[0])
      // A reply cut off at the output limit ends inside its last call: those
      // arguments are half a file, and running the call with them would do
      // something nobody asked for. Only calls that arrived whole are kept.
      .filter(([, c]) => !cutOff || completeArguments(c.function.arguments))
      .map(([, c]) => ({
        id: c.id,
        name: c.function.name,
        input: parseArguments(c.function.arguments),
      }));

    return {
      text,
      toolCalls,
      stopReason: toolCalls.length ? "tool_use" : stopReasonOf(finish),
      model: this.model,
      usage,
    };
  }
}
