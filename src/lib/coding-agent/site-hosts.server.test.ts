import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { servePublishedApp } from "@/lib/publish/serve.server";
import { publishSite, siteStore } from "@/lib/publish/sites.server";
import { capacityFor, claimAppHost } from "@/lib/publish/app-host.server";
import { heldInConsole } from "./site-hosts.server";

// Apps the Coding Agent publishes share <name>.devstation.online with apps
// published from the console: served from the same host path, one owner per
// name, and kept on Netlify's alias list. The agent's database and storage
// are stood in for by fetch; the console's store by a folder.

const AGENT = "0x00000000000000000000000000000000000000a1";
const WALLET = "0x00000000000000000000000000000000000000b2";
const ENV = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "DEVSTATION_RECORDS_DIR"];
const saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
let dir = "";

/** Agent sites by slug, with their files. */
let agentSites: Record<string, { id: string; files: Record<string, string> }> = {};

beforeAll(async () => {
  for (const k of ENV) saved[k] = process.env[k];
  dir = await mkdtemp(join(tmpdir(), "agent-hosts-"));
  process.env.DEVSTATION_RECORDS_DIR = dir;
  process.env.SUPABASE_URL = "https://db.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const rows = url.match(/^https:\/\/db\.test\/rest\/v1\/sites\?slug=eq\.([a-z0-9-]+)/);
    if (rows) {
      const site = agentSites[rows[1]];
      return Response.json(
        site
          ? [
              {
                id: site.id,
                slug: rows[1],
                name: rows[1],
                owner: AGENT,
                workspace: "ws",
                current_deploy: "d1",
                custom_domain: null,
                domain_verified: false,
              },
            ]
          : [],
      );
    }
    const file = url.match(
      /^https:\/\/db\.test\/storage\/v1\/object\/public\/sites\/([^/]+)\/d1\/(.+)$/,
    );
    if (file) {
      const site = Object.values(agentSites).find((s) => s.id === file[1]);
      const body = site?.files[decodeURIComponent(file[2])];
      return body === undefined ? new Response("no", { status: 400 }) : new Response(body);
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
});
afterEach(() => {
  agentSites = {};
});
afterAll(async () => {
  globalThis.fetch = realFetch;
  await rm(dir, { recursive: true, force: true });
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("agent apps on the console's app hosts", () => {
  it("serves an agent app at its address, as the edge rewrote it", async () => {
    agentSites = { "agent-app": { id: "s1", files: { "index.html": "<h1>agent</h1>" } } };
    const res = await servePublishedApp(
      new Request("https://agent-app.devstation.online/__ds_app/dashboard"),
      "agent-app",
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<h1>agent</h1>");
    expect(res.headers.get("x-devstation-site")).toBe("agent-app");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors");
  });

  it("still says nothing is there when neither store has the name", async () => {
    const res = await servePublishedApp(
      new Request("https://nobody-here.devstation.online/__ds_app/"),
      "nobody-here",
    );
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("Nothing here yet");
  });

  it("serves a console app first, and keeps its name from the agent", async () => {
    const store = (await siteStore())!;
    const out = await publishSite(
      store,
      { slug: "console-app", files: { "index.html": "<h1>console</h1>" }, owner: WALLET },
      "devstation.online",
    );
    expect(out.ok).toBe(true);
    agentSites = { "console-app": { id: "s2", files: { "index.html": "<h1>agent</h1>" } } };
    const res = await servePublishedApp(
      new Request("https://console-app.devstation.online/__ds_app/"),
      "console-app",
    );
    expect(await res.text()).toBe("<h1>console</h1>");
    expect(await heldInConsole("console-app", AGENT)).toBe(true);
    expect(await heldInConsole("console-app", WALLET)).toBe(false);
    expect(await heldInConsole("free-name", AGENT)).toBe(false);
  });

  it("does not prune an agent app's address when the alias list is full", async () => {
    const store = (await siteStore())!;
    agentSites = { "kept-agent-app": { id: "s3", files: { "index.html": "x" } } };
    await claimAppHost(store, "kept-agent-app", Number.POSITIVE_INFINITY);
    const desired = (await store.get<{ slugs: string[] }>("aliases/state"))?.slugs;
    const limit = (desired ?? []).length || 1;
    expect((await capacityFor(store, "another-app", limit)).ok).toBe(false);
    // Once the agent app is gone, its place is freed.
    agentSites = {};
    expect((await capacityFor(store, "another-app", limit)).ok).toBe(true);
  });
});
