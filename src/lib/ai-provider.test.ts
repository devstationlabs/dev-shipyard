import { afterEach, describe, expect, it } from "bun:test";
import { aiConfigured, aiProvider, serverConfig } from "./ai-provider.server";
import { REFUSAL_TEXT, anthropicChatStream, anthropicEffort } from "./ai-anthropic.server";
import { meterStream, tokensUsed } from "./ai-budget.server";
import { autoModel, modelAvailability } from "./agent/providers";

describe("which provider the built-in AI uses", () => {
  it("prefers Fortytwo when its key is set, as before", () => {
    expect(aiProvider({ FORTYTWO_API_KEY: "f" })).toBe("fortytwo");
    expect(aiProvider({ FORTYTWO_API_KEY: "f", ANTHROPIC_API_KEY: "a" })).toBe("fortytwo");
  });

  it("uses Anthropic when only its key is set", () => {
    expect(aiProvider({ ANTHROPIC_API_KEY: "a" })).toBe("anthropic");
    expect(serverConfig({ ANTHROPIC_API_KEY: "a" })).toMatchObject({
      provider: "anthropic",
      model: "claude-opus-5-5",
    });
  });

  it("follows AI_PROVIDER when set", () => {
    expect(
      aiProvider({ AI_PROVIDER: "anthropic", FORTYTWO_API_KEY: "f", ANTHROPIC_API_KEY: "a" }),
    ).toBe("anthropic");
    expect(aiProvider({ AI_PROVIDER: "fortytwo", ANTHROPIC_API_KEY: "a" })).toBe("fortytwo");
  });

  it("counts as configured with either key", () => {
    expect(aiConfigured({})).toBe(false);
    expect(aiConfigured({ FORTYTWO_API_KEY: "f" })).toBe(true);
    expect(aiConfigured({ ANTHROPIC_API_KEY: "a" })).toBe(true);
    expect(aiConfigured({ AI_PROVIDER: "anthropic", FORTYTWO_API_KEY: "f" })).toBe(false);
  });

  it("takes a model override", () => {
    expect(
      serverConfig({ ANTHROPIC_API_KEY: "a", AI_ANTHROPIC_MODEL: "claude-sonnet-5-5" }).model,
    ).toBe("claude-sonnet-5-5");
  });

  it("runs the Coding Agent's Auto on the same provider", () => {
    expect(autoModel({ FORTYTWO_API_KEY: "f" })).toBe("qwen-3.8-27b");
    expect(autoModel({ ANTHROPIC_API_KEY: "a" })).toBe("opus-5.5");
    expect(
      autoModel({ AI_PROVIDER: "anthropic", FORTYTWO_API_KEY: "f", ANTHROPIC_API_KEY: "a" }),
    ).toBe("opus-5.5");
  });

  it("tells the picker which models this deployment can run", () => {
    // Claude only: Auto is Opus, and Qwen (no Fortytwo key) cannot be picked.
    const claude = modelAvailability({ ANTHROPIC_API_KEY: "a" });
    expect(claude.auto).toBe("opus-5.5");
    expect(claude.unavailable).toContain("qwen-3.8-27b");
    expect(claude.unavailable).not.toContain("opus-5.5");
    // Fortytwo only: Auto is Qwen, and every Claude model needs a key.
    const qwen = modelAvailability({ FORTYTWO_API_KEY: "f" });
    expect(qwen.auto).toBe("qwen-3.8-27b");
    expect(qwen.unavailable).not.toContain("qwen-3.8-27b");
    expect(qwen.unavailable).toContain("opus-5.5");
  });

  it("keeps effort to a known level", () => {
    expect(anthropicEffort(undefined)).toBe("low");
    expect(anthropicEffort("high")).toBe("high");
    expect(anthropicEffort("extreme")).toBe("low");
  });
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function sse(events: Array<[string, unknown]>): Response {
  const body = events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("");
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const start = {
  type: "message_start",
  message: {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: {
      input_tokens: 10,
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 5,
    },
  },
};

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  return await new Response(stream).text();
}

describe("Claude replies in the OpenAI-format stream", () => {
  const opts = {
    key: "k",
    model: "claude-opus-5-5",
    effort: "low" as const,
    system: "s",
    messages: [{ role: "user" as const, content: "hi" }],
    maxTokens: 100,
    signal: new AbortController().signal,
  };

  it("turns text deltas into content deltas and reports usage", async () => {
    globalThis.fetch = (async () =>
      sse([
        ["message_start", start],
        [
          "content_block_start",
          { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        ],
        [
          "content_block_delta",
          { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Hel" } },
        ],
        [
          "content_block_delta",
          { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "lo" } },
        ],
        ["content_block_stop", { type: "content_block_stop", index: 0 }],
        [
          "message_delta",
          {
            type: "message_delta",
            delta: { stop_reason: "end_turn", stop_sequence: null },
            usage: { output_tokens: 7 },
          },
        ],
        ["message_stop", { type: "message_stop" }],
      ])) as unknown as typeof fetch;

    let measured: Parameters<typeof tokensUsed>[0] | null = null;
    const out = await readAll(
      meterStream(await anthropicChatStream(opts), (u) => {
        measured = u;
      }),
    );
    expect(out).toContain('"delta":{"content":"Hel"}');
    expect(out).toContain('"delta":{"content":"lo"}');
    expect(out).toContain('"total_tokens":22');
    expect(out.trim().endsWith("data: [DONE]")).toBe(true);
    expect(measured).not.toBeNull();
    expect(tokensUsed(measured!, 2)).toBe(22);
  });

  it("says so when Claude declines", async () => {
    globalThis.fetch = (async () =>
      sse([
        ["message_start", start],
        [
          "message_delta",
          {
            type: "message_delta",
            delta: { stop_reason: "refusal", stop_sequence: null },
            usage: { output_tokens: 0 },
          },
        ],
        ["message_stop", { type: "message_stop" }],
      ])) as unknown as typeof fetch;
    expect(await readAll(await anthropicChatStream(opts))).toContain(REFUSAL_TEXT);
  });

  it("rejects before streaming on a rate limit", async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          type: "error",
          error: { type: "rate_limit_error", message: "slow down" },
        }),
        {
          status: 429,
          headers: { "content-type": "application/json", "retry-after": "0" },
        },
      )) as unknown as typeof fetch;
    await expect(anthropicChatStream(opts)).rejects.toMatchObject({ status: 429 });
  });
});
