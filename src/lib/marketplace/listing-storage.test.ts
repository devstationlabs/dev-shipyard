import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BlobsServer } from "@netlify/blobs/server";
import { diskStore, listingStore } from "./listing-storage.server";

// The real @netlify/blobs client, pointed at its own local server through the
// same NETLIFY_BLOBS_CONTEXT a Netlify function receives. This is the code
// path production takes.

const TOKEN = "test-token";
let server: BlobsServer;
let blobDir = "";
const saved = { ctx: process.env.NETLIFY_BLOBS_CONTEXT, dir: process.env.LISTINGS_DIR };

beforeAll(async () => {
  blobDir = mkdtempSync(join(tmpdir(), "blobs-"));
  server = new BlobsServer({ directory: blobDir, token: TOKEN });
  const { port } = await server.start();
  const url = `http://localhost:${port}`;
  process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(
    JSON.stringify({ edgeURL: url, uncachedEdgeURL: url, siteID: "site", token: TOKEN }),
  ).toString("base64");
  delete process.env.LISTINGS_DIR;
});

afterAll(async () => {
  await server.stop();
  rmSync(blobDir, { recursive: true, force: true });
  if (saved.ctx === undefined) delete process.env.NETLIFY_BLOBS_CONTEXT;
  else process.env.NETLIFY_BLOBS_CONTEXT = saved.ctx;
  if (saved.dir !== undefined) process.env.LISTINGS_DIR = saved.dir;
});

describe("listing storage on Netlify", () => {
  test("uses Netlify Blobs when the function has a Blobs context", async () => {
    const store = await listingStore();
    expect(store).not.toBeNull();
    const key = `1990/7/0x${"ab".repeat(32)}.json`;
    expect(await store!.read(key)).toBeNull();
    await store!.write(key, '{"a.txt":"hi"}');
    expect(await store!.read(key)).toBe('{"a.txt":"hi"}');
  });
});

describe("listing storage on disk", () => {
  test("round-trips and refuses keys outside its folder", async () => {
    const dir = mkdtempSync(join(tmpdir(), "disk-"));
    try {
      const store = diskStore(dir);
      await store.write("1983/1/x.json", "data");
      expect(await store.read("1983/1/x.json")).toBe("data");
      expect(await store.read("1983/2/x.json")).toBeNull();
      await expect(store.write("../escape.json", "x")).rejects.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("concurrent uploads of one listing", () => {
  test("never leave a half-written file in place", async () => {
    const dir = mkdtempSync(join(tmpdir(), "race-"));
    try {
      const store = diskStore(dir);
      const key = "1990/5/0xabc.json";
      const a = JSON.stringify({ "a.txt": "a".repeat(2_000_000) });
      const b = JSON.stringify({ "b.txt": "b".repeat(2_000_000) });
      await Promise.all(Array.from({ length: 8 }, (_, i) => store.write(key, i % 2 ? a : b)));
      const final = await store.read(key);
      expect([a, b]).toContain(final as string);
      expect(readdirSync(join(dir, "1990", "5")).filter((f) => f.endsWith(".tmp"))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
