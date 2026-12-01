import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Plugin submissions, against a temporary disk store.

type Handler = (ctx: { request: Request }) => Promise<Response>;
let POST: Handler;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "plugin-subs-"));
  process.env.PLUGIN_SUBMISSIONS_DIR = dir;
  const { Route } = await import("@/routes/api.plugins");
  POST = (Route as unknown as { options: { server: { handlers: Record<string, Handler> } } })
    .options.server.handlers.POST;
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.PLUGIN_SUBMISSIONS_DIR;
});

const post = (body: unknown, ip = "10.0.0.7") =>
  POST({
    request: new Request("https://x/api/plugins", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify(body),
    }),
  });

describe("/api/plugins", () => {
  it("stores a submission with its URL and contact", async () => {
    const r = await post({
      manifestUrl: "https://partner.example/devstation-plugin.json",
      contact: "dev@partner.example",
      note: "Our lending tool",
    });
    expect(r.status).toBe(200);
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    const saved = JSON.parse(readFileSync(join(dir, files[0]), "utf8"));
    expect(saved).toMatchObject({
      manifestUrl: "https://partner.example/devstation-plugin.json",
      contact: "dev@partner.example",
    });
  });

  it("refuses bad URLs, missing contacts and floods", async () => {
    expect((await post({ manifestUrl: "http://x.example/m.json", contact: "a" })).status).toBe(400);
    expect((await post({ manifestUrl: "nope", contact: "a" })).status).toBe(400);
    expect((await post({ manifestUrl: "https://x.example/m.json" })).status).toBe(400);
    let last = 0;
    for (let i = 0; i < 11; i++) {
      last = (await post({ manifestUrl: "https://x.example/m.json", contact: "a" }, "10.0.0.8"))
        .status;
    }
    expect(last).toBe(429);
  });
});
