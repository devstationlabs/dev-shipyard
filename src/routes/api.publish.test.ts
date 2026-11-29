import { afterEach, describe, expect, test } from "bun:test";
import { CLAIM_COOKIE, sealClaims, withOwner } from "@/lib/agent-access/claims.server";
import { Route } from "@/routes/api.publish";

// GET /api/publish?owner= used to list ANY wallet's published sites, because
// the wallet came from the query string. These replay that against the real
// handler with the runner stubbed out, so they assert what we forward, not
// what some runner happens to answer.

process.env.SESSION_SECRET ??= "test-secret-for-publish-tests-000000000000";

type Handler = (ctx: { request: Request }) => Promise<Response>;
const GET = (Route as unknown as { options: { server: { handlers: Record<string, Handler> } } })
  .options.server.handlers.GET;

const ME = "0x1111111111111111111111111111111111111111";
const VICTIM = "0x2222222222222222222222222222222222222222";
const cookie = (owner: string) => `${CLAIM_COOKIE}=${sealClaims(withOwner(null, owner))}`;

const realFetch = globalThis.fetch;
const env = { url: process.env.RUNNER_URL, token: process.env.RUNNER_TOKEN };
let forwarded: { url: string; owner: string | null }[] = [];

function stubRunner() {
  process.env.RUNNER_URL = "https://runner.test";
  process.env.RUNNER_TOKEN = "t";
  forwarded = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    forwarded.push({ url: String(input), owner: h.get("x-devstation-owner") });
    return Response.json({ ok: true, sites: [] });
  }) as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = realFetch;
  if (env.url === undefined) delete process.env.RUNNER_URL;
  else process.env.RUNNER_URL = env.url;
  if (env.token === undefined) delete process.env.RUNNER_TOKEN;
  else process.env.RUNNER_TOKEN = env.token;
});

const req = (qs: string, headers: Record<string, string> = {}) =>
  new Request(`https://console.devstation.online/api/publish${qs}`, { headers });

describe("GET /api/publish listing", () => {
  test("an anonymous caller cannot list a wallet's sites", async () => {
    stubRunner();
    const res = await GET({ request: req(`?owner=${VICTIM}`) });
    expect(res.status).toBe(401);
    expect(forwarded).toHaveLength(0);
  });

  test("a signed-in caller cannot list somebody else's sites", async () => {
    stubRunner();
    const res = await GET({ request: req(`?owner=${VICTIM}`, { cookie: cookie(ME) }) });
    expect(res.status).toBe(403);
    expect(forwarded).toHaveLength(0);
  });

  test("the owner lists their own sites, forwarded as the signed wallet", async () => {
    stubRunner();
    const res = await GET({
      request: req(`?owner=${ME.toUpperCase().replace("0X", "0x")}`, { cookie: cookie(ME) }),
    });
    expect(res.status).toBe(200);
    expect(forwarded).toHaveLength(1);
    expect(forwarded[0].owner).toBe(ME);
  });

  test("the public availability check still works without a grant", async () => {
    stubRunner();
    const res = await GET({ request: req("?slug=my-app") });
    expect(res.status).toBe(200);
    expect(forwarded[0].url).toBe("https://runner.test/publish?slug=my-app");
  });

  test("the bare configured probe stays public", async () => {
    stubRunner();
    const res = await GET({ request: req("") });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { configured: boolean }).configured).toBe(true);
  });
});
