import { afterAll, beforeAll, describe, expect, it } from "bun:test";

// /api/cron/site-hosts: called every hour by the site-hosts-check scheduled
// function, and by hand after a deploy. Only with the cron secret.

const KEYS = ["CRON_SECRET", "NETLIFY_SITE_TOKEN"] as const;
const saved: Record<string, string | undefined> = {};
let GET: (c: { request: Request }) => Promise<Response>;

beforeAll(async () => {
  for (const k of KEYS) saved[k] = process.env[k];
  process.env.CRON_SECRET = "a-long-enough-cron-secret";
  delete process.env.NETLIFY_SITE_TOKEN;
  const { Route } = await import("@/routes/api.cron.site-hosts");
  GET = (
    Route.options as unknown as {
      server: { handlers: { GET: (c: { request: Request }) => Promise<Response> } };
    }
  ).server.handlers.GET;
});

afterAll(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const call = (auth?: string) =>
  GET({
    request: new Request("https://devstation.qie.digital/api/cron/site-hosts", {
      headers: auth ? { authorization: auth } : {},
    }),
  });

describe("the site hosts check", () => {
  it("refuses without the cron secret, or with a wrong one", async () => {
    expect((await call()).status).toBe(401);
    expect((await call("Bearer wrong")).status).toBe(401);
  });

  it("refuses everyone when no cron secret is set", async () => {
    const before = process.env.CRON_SECRET;
    delete process.env.CRON_SECRET;
    expect((await call("Bearer ")).status).toBe(401);
    process.env.CRON_SECRET = before;
  });

  it("does nothing, and says why, where addresses are not registered", async () => {
    const res = await call("Bearer a-long-enough-cron-secret");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, skipped: "NETLIFY_SITE_TOKEN is not set" });
  });
});
