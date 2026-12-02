// Small JSON documents the console keeps for itself: usage counters, the
// published-app index, marketplace activity. Netlify Blobs in production, a
// folder elsewhere.
//
// update() is a compare-and-swap loop: read the document and its etag, apply
// the change, write only if nobody wrote in between (Blobs' onlyIfMatch /
// onlyIfNew), else read again. That makes counters shared by every function
// instance exact, which the in-memory limiter (rateLimit.server.ts) cannot be.
// On disk it is one process, so a plain read-modify-write is already atomic
// between awaits... except across processes, which a disk store never serves.

// Node's modules are loaded when first used, not imported at the top: the
// leaderboard's server functions reach this file through dynamic imports
// that are also bundled for the browser, where a static node: import breaks
// the build.
const node = async () => ({
  fs: await import("node:fs/promises"),
  path: await import("node:path"),
});

/** Returned by an updateIf change to leave the document as it is: nothing is
 *  written, so a refused request adds no write contention. */
export const UNCHANGED: unique symbol = Symbol("unchanged");

export interface DocStore {
  get<T>(key: string): Promise<T | null>;
  /** Apply `change` to the current document (null when there is none) and
   *  save it, retrying on concurrent writes. Returns what was saved. */
  update<T>(key: string, change: (current: T | null) => T): Promise<T>;
  /** As update, but `change` may return UNCHANGED to write nothing; then the
   *  current document (possibly null) is returned. */
  updateIf<T>(key: string, change: (current: T | null) => T | typeof UNCHANGED): Promise<T | null>;
  /** Write a document outright, with no compare-and-swap. Only for keys that
   *  one writer owns, such as a published app's files under a fresh version. */
  set<T>(key: string, value: T): Promise<void>;
  /** Remove a document. Removing one that is not there is not an error. */
  delete(key: string): Promise<void>;
  /** The keys that start with `prefix`, in no particular order. */
  list(prefix: string): Promise<string[]>;
}

const KEY = /^[a-z0-9][a-z0-9/_.-]{0,200}$/;
const MAX_TRIES = 8;

function checkKey(key: string) {
  if (!KEY.test(key) || key.includes("..")) throw new Error(`Bad document key: ${key}`);
}

async function blobDocStore(name: string): Promise<DocStore> {
  const { getStore } = await import("@netlify/blobs");
  // A fresh handle per operation: getStore() copies the request's Blobs token,
  // which expires, and a warm function outlives it ("Token expired", 401).
  const blobs = () => getStore({ name, consistency: "strong" });
  const updateIf = async <T>(
    key: string,
    change: (current: T | null) => T | typeof UNCHANGED,
  ): Promise<T | null> => {
    checkKey(key);
    for (let i = 0; i < MAX_TRIES; i++) {
      const store = blobs();
      const current = await store.getWithMetadata(key, { type: "json" });
      const data = (current?.data as T | undefined) ?? null;
      const next = change(data);
      if (next === UNCHANGED) return data;
      const result = current
        ? await store.setJSON(key, next, { onlyIfMatch: current.etag })
        : await store.setJSON(key, next, { onlyIfNew: true });
      if (result.modified) return next;
      // Someone wrote first: back off a little and read again.
      await new Promise((r) => setTimeout(r, 20 + Math.random() * 60 * (i + 1)));
    }
    throw new Error(`Too much contention on ${key}`);
  };
  return {
    async get<T>(key: string) {
      checkKey(key);
      return ((await blobs().get(key, { type: "json" })) as T | null) ?? null;
    },
    updateIf,
    update: async <T>(key: string, change: (current: T | null) => T) =>
      (await updateIf<T>(key, change)) as T,
    async set<T>(key: string, value: T) {
      checkKey(key);
      await blobs().setJSON(key, value);
    },
    async delete(key: string) {
      checkKey(key);
      await blobs().delete(key);
    },
    async list(prefix: string) {
      // Every page: without `paginate` the client follows the cursor itself.
      const { blobs: found } = await blobs().list({ prefix });
      return found.map((b) => b.key);
    },
  };
}

export function diskDocStore(root: string): DocStore {
  const pathFor = async (key: string) => {
    checkKey(key);
    const { path } = await node();
    const base = path.resolve(root);
    const full = path.resolve(path.join(base, `${key}.json`));
    const inside = path.relative(base, full);
    if (!inside || inside.startsWith("..") || path.isAbsolute(inside)) throw new Error("Bad key");
    return full;
  };
  // One process: serialise updates per key so two awaits cannot interleave.
  const queues = new Map<string, Promise<unknown>>();
  const read = async <T>(key: string): Promise<T | null> => {
    const file = await pathFor(key);
    try {
      const { fs } = await node();
      return JSON.parse(await fs.readFile(file, "utf8")) as T;
    } catch {
      return null;
    }
  };
  /** Runs `work` in the key's queue, after any update already waiting. */
  const queued = <R>(key: string, work: () => Promise<R>): Promise<R> => {
    const run = (queues.get(key) ?? Promise.resolve()).then(work);
    queues.set(
      key,
      run.catch(() => undefined),
    );
    return run;
  };
  const updateIf = <T>(
    key: string,
    change: (current: T | null) => T | typeof UNCHANGED,
  ): Promise<T | null> =>
    queued(key, async (): Promise<T | null> => {
      const current = await read<T>(key);
      const next = change(current);
      if (next === UNCHANGED) return current;
      const file = await pathFor(key);
      const { fs, path } = await node();
      await fs.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(next));
      await fs.rename(tmp, file);
      return next;
    });
  return {
    get: read,
    updateIf,
    update: async <T>(key: string, change: (current: T | null) => T) =>
      (await updateIf<T>(key, change)) as T,
    set: <T>(key: string, value: T) => updateIf<T>(key, () => value).then(() => undefined),
    delete: async (key: string) => {
      const file = await pathFor(key);
      await queued(key, async () => {
        const { fs } = await node();
        await fs.rm(file, { force: true });
      });
    },
    list: async (prefix: string) => {
      const { fs, path } = await node();
      const base = path.resolve(root);
      const out: string[] = [];
      const walk = async (dir: string): Promise<void> => {
        const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const e of entries) {
          const full = path.join(dir, e.name);
          if (e.isDirectory()) await walk(full);
          else if (e.name.endsWith(".json")) {
            const key = path.relative(base, full).split(path.sep).join("/").slice(0, -5);
            if (key.startsWith(prefix)) out.push(key);
          }
        }
      };
      // Start in the folder the prefix names, not at the root.
      const dir = prefix.includes("/") ? prefix.slice(0, prefix.lastIndexOf("/")) : "";
      if (dir && (dir.includes("..") || !KEY.test(dir))) throw new Error(`Bad prefix: ${prefix}`);
      await walk(dir ? path.join(base, dir) : base);
      return out;
    },
  };
}

const stores = new Map<string, Promise<DocStore | null>>();

/**
 * The document store called `name`: Netlify Blobs when running on Netlify,
 * else the folder in env DEVSTATION_RECORDS_DIR (tests, self-hosting), else
 * .data/records on a long-lived server. Null on a serverless host without
 * Blobs, where a disk does not survive: callers then fall back to what they
 * did before (in-memory limits, no records).
 */
export function docStore(name: string): Promise<DocStore | null> {
  const dir = process.env.DEVSTATION_RECORDS_DIR;
  const cacheKey = `${name}:${dir ?? ""}`;
  let s = stores.get(cacheKey);
  if (!s) {
    s = (async () => {
      const e = process.env;
      const blobs =
        !!e.NETLIFY_BLOBS_CONTEXT ||
        !!(globalThis as { netlifyBlobsContext?: unknown }).netlifyBlobsContext ||
        !!e.NETLIFY ||
        !!e.SITE_ID;
      if (blobs) {
        try {
          return await blobDocStore(name);
        } catch (err) {
          console.error(`[devstation] Netlify Blobs unavailable for ${name}:`, err);
          if (!dir) return null;
        }
      }
      const { path } = await node();
      if (dir) return diskDocStore(path.join(dir, name));
      if (e.AWS_LAMBDA_FUNCTION_NAME || e.LAMBDA_TASK_ROOT || e.NETLIFY || e.VERCEL) return null;
      return diskDocStore(path.join(process.cwd(), ".data", "records", name));
    })();
    stores.set(cacheKey, s);
  }
  return s;
}

/** Today in UTC, for daily documents: 2026-12-01. */
export function utcDay(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}
