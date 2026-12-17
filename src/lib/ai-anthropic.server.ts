import Anthropic from "@anthropic-ai/sdk";
import type { ChatMessage } from "./ai-budget.server";

// Anthropic (Claude) as the built-in AI's model, behind /api/ai.
//
// The browser and the token meter (ai-budget.server.ts) read OpenAI-format
// SSE: `data: {"choices":[{"delta":{"content":"…"}}]}` lines, then a usage
// chunk, then `data: [DONE]`. Fortytwo answers in that format already. Claude
// is called through the official SDK and its stream events are translated to
// the same lines here, so nothing downstream changes with the provider.

/** Claude Opus 5.5 unless the operator picks another model. */
export const ANTHROPIC_DEFAULT_MODEL = "claude-opus-5-5";

/** Thinking cannot be turned off on Claude Opus 5.5, and it streams nothing
 *  visible, so effort is what keeps the first token quick. "low" suits the
 *  editor's short turns; AI_ANTHROPIC_EFFORT raises it. */
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type AnthropicEffort = (typeof EFFORTS)[number];
export function anthropicEffort(value: string | undefined): AnthropicEffort {
  return (EFFORTS as readonly string[]).includes(value ?? "") ? (value as AnthropicEffort) : "low";
}

/** Shown when Claude, and the fallback model after it, both decline. */
export const REFUSAL_TEXT = "Claude declined this request. Try rephrasing it.";

/** A provider failure, with the HTTP status the route should answer with. */
export class AnthropicUpstreamError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const encoder = new TextEncoder();
const line = (payload: unknown) => encoder.encode(`data: ${JSON.stringify(payload)}\n\n`);

/**
 * Start a Claude reply and return it as OpenAI-format SSE.
 *
 * Resolves once Claude has accepted the request, so a wrong key (401) or a
 * rate limit (429) rejects here with an AnthropicUpstreamError, before the
 * route has committed to a 200 stream.
 */
export async function anthropicChatStream(opts: {
  key: string;
  model: string;
  effort: AnthropicEffort;
  system: string;
  messages: ChatMessage[];
  maxTokens: number;
  signal: AbortSignal;
}): Promise<ReadableStream<Uint8Array>> {
  const client = new Anthropic({ apiKey: opts.key });
  let events: AsyncIterable<Anthropic.Beta.Messages.BetaRawMessageStreamEvent>;
  try {
    events = await client.beta.messages.create(
      {
        model: opts.model,
        max_tokens: opts.maxTokens,
        system: opts.system,
        messages: opts.messages,
        output_config: { effort: opts.effort },
        // A policy decline is retried on the model Anthropic picks for that
        // kind of decline, inside the same call.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        stream: true,
      },
      { signal: opts.signal },
    );
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) {
      throw new AnthropicUpstreamError(429, "Claude is rate limited");
    }
    if (err instanceof Anthropic.APIError) {
      throw new AnthropicUpstreamError(502, `Claude answered ${err.status}: ${err.message}`);
    }
    throw new AnthropicUpstreamError(502, `Claude could not be reached: ${String(err)}`);
  }

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let inputTokens = 0;
      let outputTokens = 0;
      let wroteText = false;
      let refused = false;
      try {
        for await (const event of events) {
          if (event.type === "message_start") {
            const u = event.message.usage;
            inputTokens =
              (u.input_tokens ?? 0) +
              (u.cache_creation_input_tokens ?? 0) +
              (u.cache_read_input_tokens ?? 0);
          } else if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            wroteText = true;
            controller.enqueue(
              line({ choices: [{ index: 0, delta: { content: event.delta.text } }] }),
            );
          } else if (event.type === "message_delta") {
            outputTokens = event.usage.output_tokens ?? outputTokens;
            if (event.delta.stop_reason === "refusal") refused = true;
          }
        }
        if (refused && !wroteText) {
          controller.enqueue(line({ choices: [{ index: 0, delta: { content: REFUSAL_TEXT } }] }));
        }
        controller.enqueue(
          line({
            choices: [],
            usage: {
              prompt_tokens: inputTokens,
              completion_tokens: outputTokens,
              total_tokens: inputTokens + outputTokens,
            },
          }),
        );
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      } catch (err) {
        console.error("[devstation] Claude stream failed:", err);
        controller.error(err);
      }
    },
  });
}
