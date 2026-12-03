import { afterEach, describe, expect, test } from "bun:test";
import { CLAIM_COOKIE, sealClaims, withOwner } from "@/lib/agent-access/claims.server";
import { Route } from "@/routes/api.ai";
import { AI_PROVIDER_LIST, getAiSettings } from "@/lib/ai-settings";

// The web app's AI runs on Qwen on Fortytwo, and only there. These pin what
// the proxy actually sends upstream, with fetch stubbed so no network is used.

process.env.SESSION_SECRET ??= "test-secret-for-fortytwo-tests-00000000000";
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.FORTYTWO_API_KEY;
});

type Handler = (ctx: { request: Request }) => Promise<Response>;
const post = (Route as unknown as { options: { server: { handlers: { POST: Handler } } } }).options
  .server.handlers.POST;

function request() {
  const cookie = `${CLAIM_COOKIE}=${sealClaims(withOwner(null, "0x1111111111111111111111111111111111111111"))}`;
  return new Request("https://console.devstation.online/api/ai", {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ system: "sys", messages: [{ role: "user", content: "hi" }] }),
  });
}

describe("Code with AI runs on Fortytwo Qwen", () => {
  test("the only provider and model on offer", () => {
    expect(AI_PROVIDER_LIST.map((p) => p.id)).toEqual(["fortytwo"]);
    expect(getAiSettings()).toMatchObject({
      provider: "fortytwo",
      model: "qwen/qwen3.8-27b",
      proxy: true,
    });
  });

  test("the proxy calls Fortytwo with Qwen, the server key, and reasoning off", async () => {
    process.env.FORTYTWO_API_KEY = "ft-test-key";
    let seen: { url: string; auth: string | null; body: Record<string, unknown> } | null = null;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      seen = {
        url: String(url),
        auth: new Headers(init.headers).get("authorization"),
        body: JSON.parse(String(init.body)),
      };
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    }) as typeof fetch;
    const res = await post({ request: request() });
    expect(res.status).toBe(200);
    expect(seen!.url).toBe("https://api.fortytwo.network/v1/chat/completions");
    expect(seen!.auth).toBe("Bearer ft-test-key");
    expect(seen!.body.model).toBe("qwen/qwen3.8-27b");
    expect(seen!.body.reasoning_effort).toBe("none");
    // Fortytwo rejects OpenRouter's reasoning object outright.
    expect(seen!.body.reasoning).toBeUndefined();
  });

  test("without a Fortytwo key the proxy says so instead of calling anyone", async () => {
    let called = false;
    globalThis.fetch = (async () => {
      called = true;
      return new Response("");
    }) as unknown as typeof fetch;
    const res = await post({ request: request() });
    expect(res.status).toBe(501);
    expect(called).toBe(false);
    expect(await res.text()).toContain("FORTYTWO_API_KEY");
  });
});

describe("reply length", () => {
  async function sentMaxTokens(): Promise<unknown> {
    process.env.FORTYTWO_API_KEY = "ft-test-key";
    let body: Record<string, unknown> = {};
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response("data: [DONE]\n\n", { status: 200 });
    }) as typeof fetch;
    await post({ request: request() });
    return body.max_tokens;
  }

  test("defaults to 16384, not the model's whole output window", async () => {
    delete process.env.AI_MAX_TOKENS;
    expect(await sentMaxTokens()).toBe(16_384);
  });

  test("a larger setting is clamped rather than rejected upstream", async () => {
    process.env.AI_MAX_TOKENS = "500000";
    expect(await sentMaxTokens()).toBe(235_929);
    process.env.AI_MAX_TOKENS = "64000";
    expect(await sentMaxTokens()).toBe(64_000);
    delete process.env.AI_MAX_TOKENS;
  });
});
