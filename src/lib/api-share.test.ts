import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The share endpoint, against a temporary disk store.

type Handler = (ctx: { request: Request }) => Promise<Response>;
let GET: Handler;
let POST: Handler;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "shares-"));
  process.env.SHARES_DIR = dir;
  const { Route } = await import("@/routes/api.share");
  const h = (Route as unknown as { options: { server: { handlers: Record<string, Handler> } } })
    .options.server.handlers;
  GET = h.GET;
  POST = h.POST;
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.SHARES_DIR;
});

const post = (body: unknown) =>
  POST({
    request: new Request("https://x/api/share", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.9" },
      body: JSON.stringify(body),
    }),
  });

describe("/api/share", () => {
  it("stores a project and gives it back by id, the same id for the same files", async () => {
    const files = { "contracts/T.sol": "contract T {}", "README.md": "# T" };
    const a = (await (await post({ name: "Token", files })).json()) as { id: string };
    const b = (await (await post({ name: "Token", files })).json()) as { id: string };
    expect(a.id).toBe(b.id);
    const res = await GET({ request: new Request(`https://x/api/share?id=${a.id}`) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ name: "Token", main: "contracts/T.sol", files });
  });

  it("refuses bad ids, unknown ids and bad snapshots", async () => {
    expect((await GET({ request: new Request("https://x/api/share?id=../../etc") })).status).toBe(
      400,
    );
    expect(
      (await GET({ request: new Request("https://x/api/share?id=AAAAAAAAAAAA") })).status,
    ).toBe(404);
    expect((await post({ files: { "../evil.sol": "x" } })).status).toBe(400);
    expect((await post({ files: {} })).status).toBe(400);
  });
});
