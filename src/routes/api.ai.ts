import { createFileRoute } from "@tanstack/react-router";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { adjustUsage, refundQuota, takeAmount, takeQuota } from "@/lib/records/usage.server";
import { utcDay } from "@/lib/records/doc-store.server";
import { grantOwner } from "@/lib/agent-access/claims.server";
import {
  aiLimits,
  checkChatBody,
  estimateTokens,
  maxBodyBytes,
  meterStream,
  tokensUsed,
  type ChatMessage,
} from "@/lib/ai-budget.server";
import {
  AnthropicUpstreamError,
  anthropicChatStream,
  anthropicEffort,
} from "@/lib/ai-anthropic.server";
import { isConfigured, serverConfig, type ServerConfig } from "@/lib/ai-provider.server";

// Server-side AI proxy, the only way the web app reaches a model.
//
// Every AI surface in the browser (Code with AI, the editor assistant, the App
// Builder) posts here, and this forwards to one of two providers:
//
//   Fortytwo   Qwen3.8 27B, with FORTYTWO_API_KEY
//   Anthropic  Claude (claude-opus-5-5 unless AI_ANTHROPIC_MODEL), with
//              ANTHROPIC_API_KEY, translated to the same SSE format
//              (ai-anthropic.server.ts)
//
// AI_PROVIDER ("fortytwo" or "anthropic") picks one when both keys are set;
// without it, Fortytwo is used if its key is set, otherwise Anthropic. The
// keys have no VITE_ prefix, so they never enter the client bundle, and
// neither provider is called from the browser.
//
// POST { system, messages }  → streams Fortytwo's OpenAI-format SSE back
//                              verbatim.
// GET                        → { configured } so the UI can say whether AI is
//                              available on this deployment.
//
// Rate-limited (see rateLimit.server.ts): this route holds a shared,
// operator-funded provider key with no per-user auth, so an unlimited proxy
// would let anyone burn that key's entire budget. Both a per-IP and a global
// cap apply; neither is a hard distributed guarantee (see that module's
// header comment), but it closes the "loop a curl command forever" case.
//
// What a request may cost is bounded too (ai-budget.server.ts): the input
// (AI_MAX_INPUT_CHARS, and a smaller ceiling on the system prompt), the
// output (AI_MAX_TOKENS), and the day's tokens, per wallet and for everyone
// (AI_TOKENS_PER_WALLET_DAY, AI_TOKENS_GLOBAL_DAY): a request reserves its
// most possible cost before the provider is called, is refused when the
// budget is already spent, and settles to the provider's reported usage when
// the reply ends.
const PER_IP_LIMIT = 20;
const PER_WALLET_LIMIT = 20;
const GLOBAL_LIMIT = 300;
const WINDOW_MS = 5 * 60 * 1000;

/** A misconfiguration that would otherwise surface as a bare upstream error.
 *  Logged server-side only; callers get a generic message. */
function configProblem(c: ServerConfig): string | null {
  let url: URL;
  try {
    url = new URL(c.endpoint);
  } catch {
    return `FORTYTWO_ENDPOINT is not a URL: ${c.endpoint}`;
  }
  if (url.protocol !== "https:") return "FORTYTWO_ENDPOINT must be https.";
  return null;
}

// The output ceiling (AI_MAX_TOKENS) is 16384 by default: the App Builder
// returns complete files, and a reply rewriting a few of them fits. A whole
// 15-file app in one reply can need more (one truncated at 16000 and
// surfaced as "needs another pass"); an operator who wants that raises
// AI_MAX_TOKENS, up to the provider's own maximum (see ai-budget.server.ts).
// It is a ceiling, not a target: a reply ends when the answer does. Every
// token is charged against the daily token budgets either way.
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function upstreamRequest(
  c: ServerConfig,
  system: string,
  messages: ChatMessage[],
  maxTokens: number,
  signal: AbortSignal,
) {
  const body = JSON.stringify({
    model: c.model,
    messages: [{ role: "system", content: system }, ...messages],
    temperature: 0.2,
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: maxTokens,
    // Qwen reasons before it answers, and reasoning streams as deltas with no
    // content. On a large prompt that is minutes of silence, which a
    // serverless host kills before the first visible token (seen with an
    // earlier provider: 208 KB of reasoning and no content after 300s).
    // "none" turns it off; measured on Fortytwo, a full contract then arrives
    // in about 10s. AI_REASONING_EFFORT (e.g. "low") turns it back on.
    // Fortytwo rejects OpenRouter's `reasoning` object, so it is not sent.
    reasoning_effort: process.env.AI_REASONING_EFFORT || "none",
  });

  // Rate limits and transient server errors are retried with backoff; a
  // 400/401/403 means the request or key is wrong and will fail the same way
  // every time, so it is returned at once.
  const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
  let res: Response | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    res = await fetch(c.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${c.key}`,
      },
      body,
      signal,
    });
    if (res.ok || !RETRYABLE.has(res.status)) break;
    await res.body?.cancel().catch(() => {});
    if (attempt < 2) await sleep(600 * (attempt + 1));
  }
  return res as Response;
}

export const Route = createFileRoute("/api/ai")({
  server: {
    handlers: {
      GET: () => {
        const c = serverConfig();
        // Deliberately minimal: earlier versions of this endpoint also
        // returned which specific key env vars were set (booleans, not
        // values) for debugging. That's reconnaissance for the abuse this
        // route rate-limits against, so it's gone: an anonymous caller only
        // learns whether SOME provider is configured, not which one/how.
        return Response.json({ configured: isConfigured(c) });
      },

      POST: async ({ request }) => {
        // A signed-in wallet, the same grant every other operator-funded route
        // asks for. This used to take anyone, with any system prompt, which
        // made it a free general-purpose relay for the operator's key.
        const owner = await grantOwner(request.headers.get("cookie"));
        if (!owner || !/^0x[0-9a-f]{40}$/i.test(owner)) {
          return Response.json(
            {
              ok: false,
              reason: "no_grant",
              error: {
                message: "Connect a wallet and sign once to use the built-in AI. It costs no gas.",
              },
            },
            { status: 401 },
          );
        }
        const limits = aiLimits();
        const bodyCap = maxBodyBytes(limits);
        const declared = Number(request.headers.get("content-length") ?? 0);
        if (declared > bodyCap) {
          return Response.json(
            { error: { message: "That request is too large." } },
            { status: 413 },
          );
        }
        const ip = clientKeyFromRequest(request);
        if (
          !checkRateLimit(`ai:ip:${ip}`, PER_IP_LIMIT, WINDOW_MS) ||
          !checkRateLimit(`ai:wallet:${owner.toLowerCase()}`, PER_WALLET_LIMIT, WINDOW_MS) ||
          !checkRateLimit("ai:global", GLOBAL_LIMIT, WINDOW_MS)
        ) {
          return Response.json(
            { error: { message: "Rate limit exceeded. Try again shortly." } },
            { status: 429 },
          );
        }

        const c = serverConfig();
        if (!isConfigured(c)) {
          return Response.json(
            {
              error: {
                message:
                  c.provider === "anthropic"
                    ? "AI is not configured on this deployment: ANTHROPIC_API_KEY is not set."
                    : "AI is not configured on this deployment: set FORTYTWO_API_KEY or ANTHROPIC_API_KEY.",
              },
            },
            { status: 501 },
          );
        }

        // Fail loudly on a provably-wrong key/endpoint pairing rather than
        // forwarding it and returning whatever 401 the upstream emits.
        const problem = configProblem(c);
        if (problem) {
          // The detail goes to the server log only: it names endpoints and
          // which keys are set, which is reconnaissance for a caller.
          console.error(`[api/ai] misconfigured: ${problem}`);
          return Response.json(
            { error: { message: "Server AI proxy is misconfigured. The operator has been told." } },
            { status: 500 },
          );
        }

        const raw = await request.text().catch(() => "");
        if (Buffer.byteLength(raw) > bodyCap) {
          return Response.json(
            { error: { message: "That request is too large." } },
            { status: 413 },
          );
        }
        let body: unknown = null;
        try {
          body = JSON.parse(raw);
        } catch {
          body = null;
        }
        const chat = checkChatBody(body, limits);
        if (!chat.ok) {
          return Response.json(
            { ok: false, reason: "invalid_body", error: { message: chat.message } },
            { status: chat.status },
          );
        }

        // Today's token budget, before anything is sent: the most this
        // request can cost (its input, estimated, plus its output ceiling) is
        // reserved, and refused when the wallet's, the network's or everyone's
        // budget is already spent. Settled to the real figure below.
        const who = { wallet: owner, ip };
        const day = utcDay();
        const reserved = estimateTokens(chat.inputChars) + chat.maxTokens;
        const budget = await takeAmount("tokens", who, reserved, undefined, day);
        if (!budget.ok) {
          return Response.json(
            {
              ok: false,
              reason: `quota_tokens_${budget.reason}`,
              error: { message: budget.message },
            },
            { status: 429 },
          );
        }
        // What was written against the budget, to settle or give back.
        const held = budget.enforced ? reserved : 0;
        const releaseTokens = () => adjustUsage("tokens", who, -held, undefined, day);

        // Today's capacity, the same on every instance (records/usage.server).
        const quota = await takeQuota("ai", who);
        if (!quota.ok) {
          await releaseTokens();
          return Response.json(
            { ok: false, reason: `quota_${quota.reason}`, error: { message: quota.message } },
            { status: 429 },
          );
        }

        if (c.provider === "anthropic") {
          let reply: ReadableStream<Uint8Array>;
          try {
            reply = await anthropicChatStream({
              key: c.key,
              model: c.model,
              effort: anthropicEffort(process.env.AI_ANTHROPIC_EFFORT),
              system: chat.system,
              messages: chat.messages,
              maxTokens: chat.maxTokens,
              signal: request.signal,
            });
          } catch (err) {
            await Promise.all([refundQuota("ai", who), releaseTokens()]);
            const status = err instanceof AnthropicUpstreamError ? err.status : 502;
            console.error("[devstation] Claude request failed:", err);
            const message =
              status === 429
                ? "The AI provider is busy right now. Try again in a minute."
                : "The AI provider returned an error. Try again shortly.";
            return Response.json({ error: { message } }, { status });
          }
          const meteredClaude = meterStream(reply, (usage) =>
            adjustUsage("tokens", who, tokensUsed(usage, chat.inputChars) - held, undefined, day),
          );
          return new Response(meteredClaude, {
            status: 200,
            headers: {
              "content-type": "text/event-stream; charset=utf-8",
              "cache-control": "no-cache, no-transform",
              "x-ai-provider": "anthropic",
            },
          });
        }

        let upstream: Response;
        try {
          upstream = await upstreamRequest(
            c,
            chat.system,
            chat.messages,
            chat.maxTokens,
            request.signal,
          );
        } catch (err) {
          // Nothing was spent upstream: give the use back.
          await Promise.all([refundQuota("ai", who), releaseTokens()]);
          // The provider's or the network's own error stays in the log: it
          // can name hosts, models and account details.
          console.error("[devstation] AI upstream request failed:", err);
          return Response.json(
            { error: { message: "The AI provider could not be reached. Try again shortly." } },
            { status: 502 },
          );
        }

        if (!upstream.ok || !upstream.body) {
          await Promise.all([refundQuota("ai", who), releaseTokens()]);
          const text = await upstream.text().catch(() => "");
          console.error(
            `[devstation] AI upstream answered ${upstream.status}: ${text.slice(0, 500)}`,
          );
          const status = upstream.status === 429 ? 429 : 502;
          const message =
            status === 429
              ? "The AI provider is busy right now. Try again in a minute."
              : "The AI provider returned an error. Try again shortly.";
          return Response.json({ error: { message } }, { status });
        }

        // Stream the provider's SSE straight through; the client parses it by
        // its OpenAI-format deltas. The usage chunk the provider sends last
        // (stream_options.include_usage) settles the reservation; without
        // one, the input and the streamed text are estimated (chars / 4).
        const metered = meterStream(upstream.body, (usage) =>
          adjustUsage("tokens", who, tokensUsed(usage, chat.inputChars) - held, undefined, day),
        );
        return new Response(metered, {
          status: 200,
          headers: {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-cache, no-transform",
            "x-ai-provider": "fortytwo",
          },
        });
      },
    },
  },
});
