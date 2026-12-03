import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { docStore, UNCHANGED, type DocStore } from "@/lib/records/doc-store.server";
import { releaseModelCall, runModelCall, type ModelJob } from "./model-call.server";

// The model relay: how a long model call outlives Netlify's 60-second limit.
//
// A streamed reply is cut off when its function is, and a premium answer can
// take minutes. So on Netlify a sandbox's model call (routes/api.agent.model.ts)
// is checked and its cost held as usual, then handed over:
//
//   1. The job is stored in Blobs (a request can be 3.8 MB; a background
//      function's own payload is capped at 256 KB) and the background function
//      agent-model-background is asked to run it (scripts/build-netlify-
//      functions.ts makes that function from the server bundle).
//   2. The background function (15 minutes) claims the job once, makes the
//      call and appends its lines to an output document about once a second.
//   3. The sandbox polls GET /api/agent/model/relay with its pass and gets the
//      lines after the ones it has, waiting up to 20 seconds for new ones.
//
// The lines are the same as the streamed reply's, so the sandbox reads both
// the same way (lib/agent/providers/proxy.ts).

const STORE = "agent-model-relay";
const ID = /^[a-f0-9]{32}$/;
/** How long a job may wait for the background function before the sandbox
 *  is told it never started. */
const QUEUE_TIMEOUT_MS = 90_000;
/** How long the output of a call is kept for the sandbox to collect. */
const KEEP_MS = 60 * 60_000;

export type RelayLine = Record<string, unknown>;

interface RelayOut {
  owner: string;
  workspace: string;
  state: "queued" | "running" | "done";
  lines: RelayLine[];
  /** When the job was queued. */
  at: number;
}

/**
 * Whether model calls go through the relay. AGENT_MODEL_RELAY=on or off
 * decides; unset, it is on wherever Netlify Blobs is (that is, on Netlify).
 */
export function relayEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const set = env.AGENT_MODEL_RELAY?.trim().toLowerCase();
  if (set === "off" || set === "false") return false;
  if (!env.SESSION_SECRET) return false;
  if (set === "on" || set === "true") return true;
  return (
    !!env.NETLIFY_BLOBS_CONTEXT ||
    !!(globalThis as { netlifyBlobsContext?: unknown }).netlifyBlobsContext ||
    !!env.NETLIFY ||
    !!env.SITE_ID
  );
}

function sign(id: string): string {
  return createHmac("sha256", process.env.SESSION_SECRET ?? "")
    .update(`model-relay:${id}`)
    .digest("hex");
}

function signed(id: string, sig: unknown): boolean {
  if (!ID.test(id) || typeof sig !== "string" || !process.env.SESSION_SECRET) return false;
  const a = Buffer.from(sig);
  const b = Buffer.from(sign(id));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The store, or null where there is none (then the call is streamed). */
export async function relayStore(): Promise<DocStore | null> {
  return docStore(STORE);
}

/**
 * Queue an allowed call for the background function. Returns the relay id,
 * or a Response when the call could not be handed over (its hold released).
 */
export async function startRelay(
  job: ModelJob,
  origin: string,
  store: DocStore,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string } | Response> {
  const id = randomBytes(16).toString("hex");
  const failed = async () => {
    await Promise.allSettled([store.delete(`${id}/job`), store.delete(`${id}/out`)]);
    await releaseModelCall(job);
    return Response.json(
      { ok: false, message: "DevStation's model service could not start this call. Try again." },
      { status: 503 },
    );
  };
  try {
    await store.set(`${id}/job`, job);
    await store.set<RelayOut>(`${id}/out`, {
      owner: job.owner,
      workspace: job.workspace,
      state: "queued",
      lines: [],
      at: Date.now(),
    });
    // A background function answers 202 at once and runs on its own.
    const res = await fetchImpl(`${origin}/.netlify/functions/agent-model-background`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id, sig: sign(id) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(`model relay: background function answered ${res.status}`);
      return failed();
    }
    return { id };
  } catch (error) {
    console.error("model relay: could not queue the call", error);
    return failed();
  }
}

/** Merge a batch of lines: prose into one {d}, reasoning into one {t}, and
 *  keep-alives dropped (the polls themselves keep the sandbox waiting). */
export function coalesce(lines: RelayLine[]): RelayLine[] {
  const out: RelayLine[] = [];
  for (const line of lines) {
    if ("k" in line) continue;
    const last = out[out.length - 1];
    if (typeof line.d === "string" && last && typeof last.d === "string") {
      last.d = (last.d as string) + line.d;
    } else if (typeof line.t === "number" && last && typeof last.t === "number") {
      last.t = (last.t as number) + line.t;
    } else {
      out.push({ ...line });
    }
  }
  return out;
}

/**
 * Run a queued call: the background function's work. Only a request signed
 * by this server runs anything, and a job runs at most once (a retried
 * background function finds it claimed). Never throws.
 */
export async function runRelay(
  id: string,
  sig: unknown,
  store: DocStore,
  opts: { flushMs?: number } = {},
): Promise<"ran" | "refused" | "claimed"> {
  if (!signed(id, sig)) return "refused";
  const claimed = await store
    .updateIf<RelayOut>(`${id}/out`, (out) =>
      out && out.state === "queued" ? { ...out, state: "running" } : UNCHANGED,
    )
    .catch(() => null);
  if (!claimed || claimed.state !== "running") return "claimed";
  let out: RelayOut = claimed;
  const job = await store.get<ModelJob>(`${id}/job`).catch(() => null);
  await store.delete(`${id}/job`).catch(() => undefined);

  let pending: RelayLine[] = [];
  let writing: Promise<void> = Promise.resolve();
  const abort = new AbortController();
  const flush = (done = false) => {
    const batch = pending;
    pending = [];
    writing = writing.then(async () => {
      out = { ...out, lines: out.lines.concat(coalesce(batch)), state: done ? "done" : out.state };
      try {
        // This function is the document's only writer once it has claimed it.
        await store.set(`${id}/out`, out);
      } catch (error) {
        console.error("model relay: could not write output", error);
      }
      if (!done && !abort.signal.aborted) {
        const cancelled = await store.get(`${id}/cancel`).catch(() => null);
        if (cancelled) abort.abort();
      }
    });
    return writing;
  };

  if (!job) {
    pending.push({ e: "This model call was lost before it started. Try again." });
    await flush(true);
    return "ran";
  }
  const timer = setInterval(() => void flush(), opts.flushMs ?? 1000);
  try {
    await runModelCall(job, (line) => pending.push(line), abort.signal);
  } finally {
    clearInterval(timer);
  }
  await flush(true);
  await store.delete(`${id}/cancel`).catch(() => undefined);
  return "ran";
}

export interface RelayPoll {
  lines: RelayLine[];
  /** Pass back as `from` on the next poll. */
  next: number;
  done: boolean;
}

/**
 * The lines of a call after the first `from`, waiting up to `waitMs` for new
 * ones. Null when there is no such call for this owner.
 */
export async function pollRelay(
  id: string,
  owner: string,
  from: number,
  store: DocStore,
  opts: { waitMs?: number; stepMs?: number; now?: () => number } = {},
): Promise<RelayPoll | null> {
  if (!ID.test(id)) return null;
  const now = opts.now ?? Date.now;
  const until = now() + (opts.waitMs ?? 20_000);
  for (;;) {
    const out = await store.get<RelayOut>(`${id}/out`);
    if (!out || out.owner !== owner) return null;
    if (out.lines.length > from || out.state === "done") {
      const lines = out.lines.slice(from);
      return { lines, next: from + lines.length, done: out.state === "done" };
    }
    if (out.state === "queued" && now() - out.at > QUEUE_TIMEOUT_MS) {
      return {
        lines: [{ e: "DevStation's model service did not start this call. Try again." }],
        next: from,
        done: true,
      };
    }
    if (now() >= until) return { lines: [], next: from, done: false };
    await new Promise((r) => setTimeout(r, opts.stepMs ?? 750));
  }
}

/** Ask a running call to stop (the sandbox's turn was cancelled). */
export async function cancelRelay(id: string, owner: string, store: DocStore): Promise<boolean> {
  if (!ID.test(id)) return false;
  const out = await store.get<RelayOut>(`${id}/out`);
  if (!out || out.owner !== owner) return false;
  if (out.state !== "done") await store.set(`${id}/cancel`, { at: Date.now() });
  return true;
}

/** Delete calls older than an hour (run by the daily clean-up). */
export async function sweepRelays(store: DocStore, now = Date.now()): Promise<number> {
  let removed = 0;
  for (const key of await store.list("")) {
    if (!key.endsWith("/out")) continue;
    const id = key.slice(0, -"/out".length);
    const out = await store.get<RelayOut>(key).catch(() => null);
    if (out && now - out.at < KEEP_MS) continue;
    await Promise.allSettled([
      store.delete(key),
      store.delete(`${id}/job`),
      store.delete(`${id}/cancel`),
    ]);
    removed++;
  }
  return removed;
}
