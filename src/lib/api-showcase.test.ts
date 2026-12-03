import { describe, expect, test } from "bun:test";
import { CLAIM_COOKIE, sealClaims, withOwner } from "@/lib/agent-access/claims.server";
import { Route as PublishRoute } from "@/routes/api.publish";
import { Route as ShowcaseRoute } from "@/routes/api.showcase";
import { publishedCounts } from "@/lib/records/apps.server";
import { usageToday } from "@/lib/records/usage.server";

// A publish through the console is recorded with its owner (records/apps),
// counted against today's capacity (records/usage), and only that owner can
// put it on the showcase. The site store and the records are real, in the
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
    // Other test files publish in the same run, so count from where today is.
    const before = (await usageToday())?.publish.used ?? 0;
    const res = await post(publish, "/api/publish", ME, {
      owner: ME,
      slug: "tip-jar",
      files: { "index.html": "<h1>hi</h1>" },
    });
    expect(res.status).toBe(200);
    expect((await publishedCounts())?.[ME.toLowerCase()]).toBe(1);
    expect((await usageToday())?.publish.used).toBe(before + 1);
  });

  test("a failed publish gives the use back", async () => {
    const before = (await usageToday())?.publish.used ?? 0;
    const res = await post(publish, "/api/publish", ME, {
      owner: ME,
      slug: "broken-app",
      files: { "main.js": "no index.html here" },
    });
    expect(res.status).toBe(400);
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
