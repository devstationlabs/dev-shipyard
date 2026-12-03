import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diskDocStore, type DocStore } from "@/lib/records/doc-store.server";
import type { ModelJob } from "./model-call.server";
import {
  cancelRelay,
  coalesce,
  pollRelay,
  relayEnabled,
  runRelay,
  startRelay,
  sweepRelays,
} from "./model-relay.server";

// The relay that lets a model call outlive Netlify's 60-second limit: queued
// by the model route, run once by a background function, collected by the
// sandbox. Blobs is stood in for by a folder; the database is not set up, so
// nothing is charged.

const OWNER = "0x00000000000000000000000000000000000000aa";
let dir = "";
let store: DocStore;
const saved = {
  secret: process.env.SESSION_SECRET,
  url: process.env.SUPABASE_URL,
  key: process.env.SUPABASE_SERVICE_ROLE_KEY,
};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "relay-"));
  store = diskDocStore(dir);
  process.env.SESSION_SECRET = "relay-test-secret-0123456789abcdef";
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
  for (const [k, v] of [
    ["SESSION_SECRET", saved.secret],
    ["SUPABASE_URL", saved.url],
    ["SUPABASE_SERVICE_ROLE_KEY", saved.key],
  ] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const job = (model = "no-such-model"): ModelJob => ({
  owner: OWNER,
  workspace: "ws",
  model,
  premium: false,
  pay: "free",
  reserved: null,
  turn: "ws:1",
  markup: 1,
  inputTokens: 10,
  maxTokens: undefined,
  body: { system: "sys", messages: [{ role: "user", content: "hi" }] },
});

/** A background function stand-in that remembers what it was asked. */
function background(status = 202) {
  const calls: { url: string; body: { id: string; sig: string } }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

describe("model relay", () => {
  it("is on where Netlify Blobs is, and AGENT_MODEL_RELAY decides", () => {
    const s = "x".repeat(32);
    expect(relayEnabled({ SESSION_SECRET: s })).toBe(false);
    expect(relayEnabled({ SESSION_SECRET: s, NETLIFY: "true" })).toBe(true);
    expect(relayEnabled({ SESSION_SECRET: s, NETLIFY: "true", AGENT_MODEL_RELAY: "off" })).toBe(
      false,
    );
    expect(relayEnabled({ SESSION_SECRET: s, AGENT_MODEL_RELAY: "on" })).toBe(true);
    expect(relayEnabled({ AGENT_MODEL_RELAY: "on" })).toBe(false);
  });

  it("merges a batch of lines and drops keep-alives", () => {
    expect(coalesce([{ d: "a" }, { k: 1 }, { d: "b" }, { t: 2 }, { t: 3 }, { d: "c" }])).toEqual([
      { d: "ab" },
      { t: 5 },
      { d: "c" },
    ]);
  });

  it("queues a call, runs it once, and hands its lines to its owner only", async () => {
    const bg = background();
    const started = await startRelay(job(), "https://site.test", store, bg.fetchImpl);
    expect(started instanceof Response).toBe(false);
    const { id } = started as { id: string };
    expect(bg.calls[0].url).toBe("https://site.test/.netlify/functions/agent-model-background");
    expect(bg.calls[0].body.id).toBe(id);

    // Nothing yet: the poll waits, then comes back empty.
    const early = await pollRelay(id, OWNER, 0, store, { waitMs: 10, stepMs: 5 });
    expect(early).toEqual({ lines: [], next: 0, done: false });

    // A forged run is refused; the signed one runs; a retry finds it claimed.
    expect(await runRelay(id, "0".repeat(64), store)).toBe("refused");
    expect(await runRelay(id, bg.calls[0].body.sig, store, { flushMs: 5 })).toBe("ran");
    expect(await runRelay(id, bg.calls[0].body.sig, store)).toBe("claimed");

    const done = await pollRelay(id, OWNER, 0, store, { waitMs: 10 });
    expect(done?.done).toBe(true);
    expect(String(done?.lines[0].e)).toContain("not one of the models on offer");
    expect(done?.next).toBe(1);
    // The job itself is gone once claimed.
    expect(await store.get(`${id}/job`)).toBeNull();

    expect(await pollRelay(id, "0x00000000000000000000000000000000000000bb", 0, store)).toBeNull();
    expect(await pollRelay("not-an-id", OWNER, 0, store)).toBeNull();
  });

  it("gives the call back when the background function cannot be reached", async () => {
    const bg = background(500);
    const out = await startRelay(job(), "https://site.test", store, bg.fetchImpl);
    expect(out instanceof Response && out.status).toBe(503);
    const id = bg.calls[0].body.id;
    expect(await store.get(`${id}/out`)).toBeNull();
    expect(await store.get(`${id}/job`)).toBeNull();
  });

  it("tells the sandbox when the background function never started", async () => {
    const bg = background();
    const { id } = (await startRelay(job(), "https://s", store, bg.fetchImpl)) as { id: string };
    const later = Date.now() + 5 * 60_000;
    const poll = await pollRelay(id, OWNER, 0, store, { waitMs: 0, now: () => later });
    expect(poll?.done).toBe(true);
    expect(String(poll?.lines[0].e)).toContain("did not start");
  });

  it("lets only the owner cancel, and clears old calls", async () => {
    const bg = background();
    const { id } = (await startRelay(job(), "https://s", store, bg.fetchImpl)) as { id: string };
    expect(await cancelRelay(id, "0x00000000000000000000000000000000000000bb", store)).toBe(false);
    expect(await cancelRelay(id, OWNER, store)).toBe(true);
    expect(await store.get(`${id}/cancel`)).not.toBeNull();

    const removed = await sweepRelays(store, Date.now() + 2 * 60 * 60_000);
    expect(removed).toBeGreaterThan(0);
    expect(await store.get(`${id}/out`)).toBeNull();
    expect(await store.get(`${id}/cancel`)).toBeNull();
  });
});
