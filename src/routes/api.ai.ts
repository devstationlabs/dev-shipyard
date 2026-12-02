import { createFileRoute } from "@tanstack/react-router";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { refundQuota, takeQuota } from "@/lib/records/usage.server";
import { CLAIM_COOKIE, openClaims, ownerOf, readCookie } from "@/lib/agent-access/claims.server";

// Server-side AI proxy, the only way the web app reaches a model.
//
// Every AI surface in the browser (Code with AI, the editor assistant, the App
// Builder) posts here, and this forwards to Qwen3.8 27B on the Fortytwo
// network with the deployment's FORTYTWO_API_KEY. The key has no VITE_ prefix,
// so it never enters the client bundle. Fortytwo does not accept browser
// calls (no CORS), so there is no client-side alternative to this route.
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
const PER_IP_LIMIT = 20;
const PER_WALLET_LIMIT = 20;
const GLOBAL_LIMIT = 300;
const WINDOW_MS = 5 * 60 * 1000;
/** The App Builder's largest prompts are a few hundred KB of project files. */
const MAX_BODY_BYTES = 1_000_000;

interface ServerConfig {
  endpoint: string;
  key: string;
  model: string;
}

const FORTYTWO_ENDPOINT = "https://api.fortytwo.network/v1/chat/completions";
const FORTYTWO_MODEL = "qwen/qwen3.8-27b";

// Server-only env, read per request (some hosts bind env per request).
function serverConfig(): ServerConfig {
  const e = process.env;
  return {
    endpoint: e.FORTYTWO_ENDPOINT || FORTYTWO_ENDPOINT,
    key: e.FORTYTWO_API_KEY || "",
    model: e.FORTYTWO_MODEL || FORTYTWO_MODEL,
  };
}

function isConfigured(c: ServerConfig): boolean {
  return !!c.endpoint && !!c.key;
}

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

// The App Builder must return the COMPLETE contents of every file it changes,
// and a generated app.js alone is ~2800 tokens. At 4096 a reply rewriting two
// or three files was cut off mid-function, saved as a broken file, and
// surfaced to the user as "needs another pass" with nothing they could do
// about it. Sized for a few complete files rather than one.
// A real app is 15+ complete files: measured: a swap app truncated mid-run at
// 16000 and surfaced as "needs another pass", so the ceiling is well above
// what one app costs.
//
// It is a ceiling, not a target: a reply ends when the answer does. Fortytwo
// rejects any max_tokens above 235,929 for qwen/qwen3.8-27b ("must be an
// integer from 1 to 235929", checked live), and the model's whole window is
// about 262k tokens, so that is the most one reply can ever be. A larger
// AI_MAX_TOKENS is clamped to it rather than failing every request.
const FORTYTWO_MAX_OUTPUT_TOKENS = 235_929;
function maxTokens(): number {
  const configured = Number(process.env.AI_MAX_TOKENS ?? FORTYTWO_MAX_OUTPUT_TOKENS);
  if (!Number.isFinite(configured) || configured < 1) return FORTYTWO_MAX_OUTPUT_TOKENS;
  return Math.min(Math.floor(configured), FORTYTWO_MAX_OUTPUT_TOKENS);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface ChatBody {
  system?: unknown;
  messages?: unknown;
}

async function upstreamRequest(
  c: ServerConfig,
  system: string,
  messages: unknown[],
  signal: AbortSignal,
) {
  const body = JSON.stringify({
    model: c.model,
    messages: [{ role: "system", content: system }, ...messages],
    temperature: 0.2,
    stream: true,
    stream_options: { include_usage: true },
    max_tokens: maxTokens(),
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
        const owner = ownerOf(openClaims(readCookie(request.headers.get("cookie"), CLAIM_COOKIE)));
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
        const declared = Number(request.headers.get("content-length") ?? 0);
        if (declared > MAX_BODY_BYTES) {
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
                message: "AI is not configured on this deployment: FORTYTWO_API_KEY is not set.",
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
        if (raw.length > MAX_BODY_BYTES) {
          return Response.json(
            { error: { message: "That request is too large." } },
            { status: 413 },
          );
        }
        let body: ChatBody | null = null;
        try {
          body = JSON.parse(raw) as ChatBody;
        } catch {
          body = null;
        }
        const system = typeof body?.system === "string" ? body.system : "";
        const messages = Array.isArray(body?.messages) ? body.messages : [];

        // Today's capacity, the same on every instance (records/usage.server).
        const who = { wallet: owner, ip };
        const quota = await takeQuota("ai", who);
        if (!quota.ok) {
          return Response.json(
            { ok: false, reason: `quota_${quota.reason}`, error: { message: quota.message } },
            { status: 429 },
          );
        }

        let upstream: Response;
        try {
          upstream = await upstreamRequest(c, system, messages, request.signal);
        } catch (err) {
          // Nothing was spent upstream: give the use back.
          await refundQuota("ai", who);
          // The provider's or the network's own error stays in the log: it
          // can name hosts, models and account details.
          console.error("[devstation] AI upstream request failed:", err);
          return Response.json(
            { error: { message: "The AI provider could not be reached. Try again shortly." } },
            { status: 502 },
          );
        }

        if (!upstream.ok || !upstream.body) {
          await refundQuota("ai", who);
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
        // its OpenAI-format deltas.
        return new Response(upstream.body, {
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
