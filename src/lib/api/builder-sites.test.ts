import { describe, expect, test } from "bun:test";
import { CLAIM_COOKIE, sealClaims, withOwner } from "@/lib/agent-access/claims.server";
import { Route as PublishRoute } from "@/routes/api.publish";
import { Route as ShowcaseRoute } from "@/routes/api.showcase";
import { OVERVIEW_LIMITS, builderSites, overviewAllowed } from "./builder.functions";

// The builder dashboard is readable by anyone for any wallet. Its published
// sites are the wallet's own business, except the ones it chose to list on
// the showcase.

process.env.SESSION_SECRET ??= "test-secret-for-publish-tests-000000000000";

type Handler = (ctx: { request: Request }) => Promise<Response>;
const handlers = (r: unknown) =>
  (r as { options: { server: { handlers: Record<string, Handler> } } }).options.server.handlers;

const BUILDER = "0x7777777777777777777777777777777777777777";
const T = Date.now().toString(36);
const post = (handler: Handler, path: string, body: unknown) =>
  handler({
    request: new Request(`https://console.devstation.online${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://console.devstation.online",
        cookie: `${CLAIM_COOKIE}=${sealClaims(withOwner(null, BUILDER))}`,
        "x-forwarded-for": "10.8.8.8",
      },
      body: JSON.stringify(body),
    }),
  });

describe("a builder's published sites on the public overview", () => {
  test("the builder sees all of them; anyone else only the showcased ones", async () => {
    for (const slug of [`shown-${T}`, `unlisted-${T}`]) {
      const r = await post(handlers(PublishRoute).POST, "/api/publish", {
        slug,
        owner: BUILDER,
        files: { "index.html": "x" },
      });
      expect(r.status).toBe(200);
    }
    const shown = await post(handlers(ShowcaseRoute).POST, "/api/showcase", {
      url: `https://shown-${T}.devstation.online`,
      show: true,
    });
    expect(shown.status).toBe(200);

    const own = (await builderSites(BUILDER, BUILDER.toUpperCase().replace("0X", "0x")))!;
    expect(own.map((s) => s.slug).sort()).toEqual([`shown-${T}`, `unlisted-${T}`]);
    for (const viewer of [null, "0x8888888888888888888888888888888888888888"]) {
      const theirs = (await builderSites(BUILDER, viewer))!;
      expect(theirs.map((s) => s.slug)).toEqual([`shown-${T}`]);
    }
  });

  test("overviews are rate limited per caller, uncached ones more tightly", async () => {
    const caller = `test-caller-${T}`;
    for (let i = 0; i < OVERVIEW_LIMITS.uncached; i++)
      expect(await overviewAllowed(caller, false)).toBe(true);
    expect(await overviewAllowed(caller, false)).toBe(false);
    // A cached overview is still served, up to the overall allowance.
    expect(await overviewAllowed(caller, true)).toBe(true);
    for (let i = OVERVIEW_LIMITS.uncached + 2; i < OVERVIEW_LIMITS.all; i++)
      await overviewAllowed(caller, true);
    expect(await overviewAllowed(caller, true)).toBe(false);
  });
});
