import { afterEach, describe, expect, test } from "bun:test";
import { CLAIM_COOKIE, sealClaims, withOwner } from "@/lib/agent-access/claims.server";
import { Route as PublishRoute } from "@/routes/api.publish";
import { Route as ShowcaseRoute } from "@/routes/api.showcase";
import { publishedCounts } from "@/lib/records/apps.server";
import { usageToday } from "@/lib/records/usage.server";

// A publish through the console is recorded with its owner (records/apps),
// counted against today's capacity (records/usage), and only that owner can
// put it on the showcase. The runner is stubbed; the records are real, in the
// run's own folder (test/preload.ts).

process.env.SESSION_SECRET ??= "test-secret-for-publish-tests-000000000000";

type Handler = (ctx: { request: Request }) => Promise<Response>;
const handlers = (r: unknown) =>
  (r as { options: { server: { handlers: Record<string, Handler> } } }).options.server.handlers;
const publish = handlers(PublishRoute).POST;
const showcase = handlers(ShowcaseRoute);

const ME = "0x3333333333333333333333333333333333333333";
const OTHER = "0x4444444444444444444444444444444444444444";
const cookie = (owner: string) => `${CLAIM_COOKIE}=${sealClaims(withOwner(null, owner))}`;

const realFetch = globalThis.fetch;
const env = { url: process.env.RUNNER_URL, token: process.env.RUNNER_TOKEN };
afterEach(() => {
  globalThis.fetch = realFetch;
  process.env.RUNNER_URL = env.url;
  process.env.RUNNER_TOKEN = env.token;
});

function stubRunner(answer: { status: number; body: unknown }) {
  process.env.RUNNER_URL = "https://runner.test";
  process.env.RUNNER_TOKEN = "t";
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(answer.body), {
      status: answer.status,
    })) as unknown as typeof fetch;
}

const post = (handler: Handler, path: string, owner: string, body: unknown) =>
  handler({
    request: new Request(`https://console.test${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: cookie(owner),
        "x-forwarded-for": "10.9.9.9",
      },
      body: JSON.stringify(body),
    }),
  });

describe("published apps, the showcase and today's capacity", () => {
  test("a publish is recorded for its owner and counted", async () => {
    stubRunner({ status: 200, body: { ok: true, url: "https://tip-jar.devstation.online" } });
    const res = await post(publish, "/api/publish", ME, {
      owner: ME,
      slug: "tip-jar",
      files: { "index.html": "<h1>hi</h1>" },
    });
    expect(res.status).toBe(200);
    expect((await publishedCounts())?.[ME.toLowerCase()]).toBe(1);
    expect((await usageToday())?.publish.used).toBe(1);
  });

  test("a failed publish gives the use back", async () => {
    stubRunner({ status: 500, body: { ok: false } });
    const before = (await usageToday())?.publish.used ?? 0;
    const res = await post(publish, "/api/publish", ME, {
      owner: ME,
      slug: "broken-app",
      files: { "index.html": "<h1>x</h1>" },
    });
    expect(res.status).toBe(500);
    expect((await usageToday())?.publish.used).toBe(before);
  });

  test("only the owner puts it on the showcase, which then lists it", async () => {
    const url = "https://tip-jar.devstation.online";
    const stranger = await post(showcase.POST, "/api/showcase", OTHER, { url, show: true });
    expect(stranger.status).toBe(403);
    const mine = await post(showcase.POST, "/api/showcase", ME, {
      url: `${url}/`,
      show: true,
      tagline: "Tips for creators",
    });
    expect(mine.status).toBe(200);
    const list = (await (
      await showcase.GET({ request: new Request("https://console.test/api/showcase") })
    ).json()) as { apps: Array<{ url: string; owner: string; tagline?: string }> };
    expect(list.apps).toContainEqual(
      expect.objectContaining({ url, owner: ME.toLowerCase(), tagline: "Tips for creators" }),
    );
    // Signed-out callers cannot change anything.
    const anon = await showcase.POST({
      request: new Request("https://console.test/api/showcase", {
        method: "POST",
        body: JSON.stringify({ url, show: false }),
      }),
    });
    expect(anon.status).toBe(401);
  });
});
