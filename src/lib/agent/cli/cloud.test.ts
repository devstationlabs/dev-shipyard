import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { cloudChat, cloudUse } from "./cloud";
import type { Terminal } from "./commands";

const originalFetch = globalThis.fetch;
const originalConfig = process.env.XDG_CONFIG_HOME;
const originalSite = process.env.DEVSTATION_URL;
let temporary = "";

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalConfig === undefined) delete process.env.XDG_CONFIG_HOME; else process.env.XDG_CONFIG_HOME = originalConfig;
  if (originalSite === undefined) delete process.env.DEVSTATION_URL; else process.env.DEVSTATION_URL = originalSite;
  if (temporary) rmSync(temporary, { recursive: true, force: true });
});

test("CLI continues an account project through the web agent endpoint", async () => {
  temporary = mkdtempSync(join(tmpdir(), "devstation-cloud-test-"));
  process.env.XDG_CONFIG_HOME = temporary;
  process.env.DEVSTATION_URL = "https://console.example.test";
  mkdirSync(join(temporary, "devstation"));
  writeFileSync(join(temporary, "devstation", "account.json"), JSON.stringify({
    site: process.env.DEVSTATION_URL, supabaseUrl: "https://supabase.example.test", supabaseKey: "public",
    accessToken: "test-access", refreshToken: "test-refresh", expiresAt: Math.floor(Date.now() / 1000) + 3600,
    email: "builder@example.test", projectId: null, conversationId: null,
  }));
  const projectId = "10000000-0000-4000-8000-000000000001";
  const conversationId = "20000000-0000-4000-8000-000000000001";
  let posted: Record<string, unknown> = {};
  globalThis.fetch = (async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path === "/api/projects") return Response.json({ projects: [{ id: projectId, title: "DevToken", kind: "contract" }] });
    if (path === "/api/conversations") return Response.json({ conversations: [{ id: conversationId, project_id: projectId, title: "Create token" }] });
    if (path === "/api/agent-turn") {
      posted = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({ session: { id: "30000000-0000-4000-8000-000000000001", conversationId, projectId,
        status: "completed", reply: "Vesting added to the existing token project.", progress: "", error: null } });
    }
    throw new Error(`Unexpected request: ${path}`);
  }) as typeof fetch;
  const lines: string[] = [];
  const terminal: Terminal = { out: (line) => lines.push(line), err: (line) => lines.push(line),
    ask: async () => "", colour: false };
  expect(await cloudUse(terminal, projectId.slice(0, 8))).toBe(0);
  expect(await cloudChat(terminal, "Add vesting to it")).toBe(0);
  expect(posted).toEqual({ prompt: "Add vesting to it", projectId, conversationId });
  expect(lines.join("\n")).toContain("Vesting added");
  const saved = JSON.parse(readFileSync(join(temporary, "devstation", "account.json"), "utf8")) as { projectId: string; conversationId: string };
  expect(saved.projectId).toBe(projectId);
  expect(saved.conversationId).toBe(conversationId);
});
