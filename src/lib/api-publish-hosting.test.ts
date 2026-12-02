import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { CLAIM_COOKIE, sealClaims, withOwner } from "@/lib/agent-access/claims.server";
import { Route } from "@/routes/api.publish";
import { desiredSlugs } from "@/lib/publish/app-host.server";
import { readSite, siteStore } from "@/lib/publish/sites.server";
import { appsOf } from "@/lib/records/apps.server";
import { usageToday } from "@/lib/records/usage.server";

// /api/publish on a Netlify deployment, against a fake Netlify API: an app is
// recorded (leaderboard, showcase) only once its address is live, and a new
// app is refused, with nothing spent, once every address is taken.

process.env.SESSION_SECRET ??= "test-secret-for-publish-tests-000000000000";

type Handler = (ctx: { request: Request }) => Promise<Response>;
const H = (Route as unknown as { options: { server: { handlers: Record<string, Handler> } } })
  .options.server.handlers;

const ME = "0x5555555555555555555555555555555555555555";
const T = Date.now().toString(36);
const cookie = `${CLAIM_COOKIE}=${sealClaims(withOwner(null, ME))}`;
const files = { "index.html": "<h1>hi</h1>" };

const post = (slug: string) =>
  H.POST({
    request: new Request("https://console.devstation.online/api/publish", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://console.devstation.online",
        cookie,
        "x-forwarded-for": "10.7.7.7",
      },
      body: JSON.stringify({ slug, files, owner: ME }),
    }),
  });

// A Netlify deployment, without the variables that would also switch the
// stores to Netlify Blobs.
const HOSTING = {
  AWS_LAMBDA_FUNCTION_NAME: "server",
  NETLIFY_SITE_TOKEN: "tok",
  NETLIFY_SITE_ID: "site-1",
};
const realFetch = globalThis.fetch;
let aliases: string[] = [];
let netlifyUp = true;

beforeEach(() => {
  Object.assign(process.env, HOSTING);
  aliases = ["console.devstation.online"];
  netlifyUp = true;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (!String(url).startsWith("https://api.netlify.com/")) throw new Error(`unexpected ${url}`);
    if (!netlifyUp) return new Response("down", { status: 502 });
    if (init?.method === "PATCH") aliases = JSON.parse(String(init.body)).domain_aliases;
    return Response.json({ domain_aliases: aliases });
  }) as unknown as typeof fetch;
});
afterEach(() => {
  for (const k of [...Object.keys(HOSTING), "NETLIFY_MAX_ALIASES"]) delete process.env[k];
  globalThis.fetch = realFetch;
});

const used = async () => (await usageToday())?.publish.used ?? 0;

describe("publishing on Netlify", () => {
  test("a live address: recorded, and the alias is there", async () => {
    const slug = `live-${T}`;
    const r = await post(slug);
    expect(await r.json()).toMatchObject({ ok: true, slug, live: true });
    expect(aliases).toContain(`${slug}.devstation.online`);
    expect(aliases).toContain("console.devstation.online");
    expect((await appsOf(ME))?.some((a) => a.siteId === `site-${slug}`)).toBe(true);
  });

  test("an address Netlify would not take: saved, live: false with why, not recorded", async () => {
    const slug = `dark-${T}`;
    netlifyUp = false;
    const before = await used();
    const r = await post(slug);
    const body = (await r.json()) as { ok: boolean; live: boolean; note?: string };
    expect(body).toMatchObject({ ok: true, live: false });
    expect(body.note).toContain("Netlify");
    expect((await appsOf(ME))?.some((a) => a.siteId === `site-${slug}`)).toBe(false);
    expect(await used()).toBe(before);
    // Publishing again once Netlify answers makes it live, and only then
    // is it counted.
    netlifyUp = true;
    expect(await (await post(slug)).json()).toMatchObject({ ok: true, live: true });
    expect((await appsOf(ME))?.some((a) => a.siteId === `site-${slug}`)).toBe(true);
  });

  test("full: a new app is refused with nothing spent; an app already live republishes", async () => {
    const store = (await siteStore())!;
    const taken = (await desiredSlugs(store)).length;
    process.env.NETLIFY_MAX_ALIASES = String(taken);
    const before = await used();
    const slug = `late-${T}`;
    const r = await post(slug);
    expect(r.status).toBe(503);
    expect(((await r.json()) as { message: string }).message).toBe(
      `DevStation can host ${taken} live apps right now; it is full. Try again later or contact us.`,
    );
    expect(await used()).toBe(before);
    expect(await readSite(store, slug)).toBeNull();
    expect((await appsOf(ME))?.some((a) => a.siteId === `site-${slug}`)).toBe(false);
    // Replacing an app that already has its address takes no new place.
    const again = await post(`live-${T}`);
    expect(again.status).toBe(200);
  });

  test("taking an app down frees its place and its address", async () => {
    const slug = `live-${T}`;
    aliases = ["console.devstation.online", `${slug}.devstation.online`];
    const r = await H.DELETE({
      request: new Request("https://console.devstation.online/api/publish", {
        method: "DELETE",
        headers: {
          "content-type": "application/json",
          origin: "https://console.devstation.online",
          cookie,
        },
        body: JSON.stringify({ slug, owner: ME }),
      }),
    });
    expect(r.status).toBe(200);
    expect(aliases).not.toContain(`${slug}.devstation.online`);
    expect(aliases).toContain("console.devstation.online");
    expect(await desiredSlugs((await siteStore())!)).not.toContain(slug);
  });
});
