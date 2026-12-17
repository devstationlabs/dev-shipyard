// The Coding Agent in the browser: one conversation over one workspace.
//
// This is the CLI's engine running on the runner. A person starts from nothing,
// from files they upload, from one of their apps, or from any public GitHub
// repository, and then talks to the agent. Every message is another run of the
// orchestrator over the SAME workspace, carrying the conversation forward, so
// the second thing they ask can be about the first -- which is what the CLI
// does and what the two older web paths did not: the App Builder could only
// make web apps, and the repository agent took one goal and stopped.
//
// Nothing here needs GitHub. A public repository is downloaded without a token.
// Accounts the person connected (GitHub, Vercel, Netlify, Railway, Supabase)
// reach a turn as environment variables for its commands, only when they own
// the workspace, and are scrubbed from every event; no model key ever does
// (model calls go through DevStation's proxy with a pass for the turn).

import {
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative, sep } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import {
  Orchestrator,
  type AgentEvent,
  type ApprovalRequest,
  type Handoff,
} from "../../../src/lib/agent/orchestrator";
import type { ProviderMessage } from "../../../src/lib/agent/providers/types";
import { APPS_DOMAIN } from "../../../src/lib/site-hosts";
import { compactTimeline, type SavedStep } from "../../../src/lib/coding-agent/steps";
import {
  condenseHistory,
  messagesFromMemory,
  type MemoryEntry,
} from "../../../src/lib/coding-agent/conversation-memory";
import { isControlPath, looksBinary, Workspace } from "../../../src/lib/agent/workspace";
import { initLocalRepo, materialise, readWorkspace } from "../../../src/lib/agent/repo-session";
import { sharedFile } from "../../../src/lib/agent/media";
import {
  ProxyProvider,
  fundDeployer,
  heartbeat,
  providerForModel,
  type ModelProvider,
  type ProxyTarget,
} from "../../../src/lib/agent/providers";
import {
  PLAN_MODE_ADDENDUM,
  SANDBOX_ADDENDUM,
  SANDBOX_NETWORK_ADDENDUM,
} from "../../../src/lib/agent/system-prompt";
import { allowedEnv, hostExecutor, type Executor } from "../../../src/lib/agent/executor";
import { McpHub, loadConfig } from "../../../src/lib/agent/mcp";
import { runShell } from "../../../src/lib/agent/shell";
import {
  readinessProblem,
  sandboxExecutor,
  sandboxReadiness,
} from "../../../src/lib/agent/sandbox-exec";
import { embeddingsFromEnv } from "../../../src/lib/agent/memory/embeddings";
import { indexWorkspace, openStore } from "../../../src/lib/agent/memory/workspace-index";
import type { MemoryStore } from "../../../src/lib/agent/memory/store";
import { filesFromArchive, readTarGz } from "../../../src/lib/repo-archive";
import { parseRepo } from "../../../src/lib/github-repos";
import { sandboxEnabled } from "./sandbox-mode";
import { LIMITS } from "./limits";
import { stateDir } from "./state-dir";

const STATE_DIR = stateDir();
const DEFAULT_DIR = join(STATE_DIR, "workspaces");

/** A workspace is kept this long after it was last touched. The browser holds
 *  a copy of the files, so a swept workspace is recreated from them rather
 *  than lost. */
export const WORKSPACE_TTL_MS = 3 * 24 * 60 * 60 * 1000;
export const MAX_WORKSPACES = 60;
/** Runs at once across everybody. Each is a container and a model loop, and
 *  this host shares its memory with the build queue. */
export const MAX_RUNNING = 2;
/** One turn's limits. In a project's own machine the agent works on with
 *  nobody watching (its heartbeat keeps the machine up), so a turn may take
 *  as long as building a whole app takes; on a shared host it is shorter. */
const MAX_STEPS = (env: NodeJS.ProcessEnv = process.env) =>
  Number(env.AGENT_MAX_STEPS) || (env.DEVSTATION_ISOLATED_HOST === "1" ? 150 : 60);
const MAX_MS = (env: NodeJS.ProcessEnv = process.env) =>
  (Number(env.AGENT_MAX_MINUTES) || (env.DEVSTATION_ISOLATED_HOST === "1" ? 60 : 20)) * 60_000;
/** Messages that can wait for the turn before them. */
export const MAX_QUEUED = 10;
/** Finished turns kept for a browser that was away to catch up on. */
const MAX_RECENT = 10;
/** How often a machine with work checks in (routes/api.model.heartbeat.ts). */
const HEARTBEAT_MS = 4 * 60_000;
const MAX_EVENTS = 300;
/** Conversation carried between messages. Older exchanges are condensed, not
 *  dropped, always at a user message so a tool result never loses its call. */
const MAX_HISTORY_CHARS = 300_000;
/** Largest upload or import handed to a workspace. */
export const MAX_SOURCE_FILES = 5000;
export const MAX_SOURCE_BYTES = 12 * 1024 * 1024;

const STOPPED =
  "The runner restarted while this was working. Your files are still here: send the message again.";

export type WorkspacePhase = "idle" | "running" | "error" | "cancelled";
export type PreviewPhase = "none" | "building" | "ready" | "error" | "unsupported";

export interface WorkspaceSource {
  kind: "blank" | "files" | "github";
  /** owner/name, when the files came from (or belong to) a GitHub repository. */
  repo?: string;
  ref?: string;
}

export interface WorkspaceSession {
  id: string;
  owner: string;
  root: string;
  source: WorkspaceSource;
  createdAt: number;
  /** When the current or last turn started, for the chat's running timer. */
  turnStartedAt?: number;
  /** Background commands still running (a dev server the agent started). */
  jobs?: number;
  /** Tokens the model has reasoned since its last step, for the status line. */
  thinking?: number;
  updatedAt: number;
  phase: WorkspacePhase;
  status: string;
  /** What the person asked in the current or most recent turn. */
  prompt: string;
  /** The agent's words for the current or most recent turn. */
  reply: string;
  /** Tool steps of the current or most recent turn. */
  events: AgentEvent[];
  /** Completed turns, including ones that failed. The browser uses this to
   *  know a turn it has not yet shown has finished. */
  turns: number;
  steps: number;
  costUsd: number;
  changed: string[];
  handoffs: Handoff[];
  error: string | null;
  /** Bumped when a turn finishes, so the browser knows to fetch the files. */
  revision: number;
  fileCount: number;
  preview: {
    phase: PreviewPhase;
    revision: number;
    message: string | null;
    /** Set when the preview was refreshed mid-run, so viewers fetch it again. */
    live?: number;
  };
  /** Other wallets the owner has added as builders, lowercased. */
  collaborators?: string[];
  /** Messages sent while a turn ran, in the order they will run. What each
   *  needs to run (its pass, connected accounts) is held in memory only. */
  queue?: QueuedTurn[];
  /** The last few finished turns, oldest first, so a browser that was away
   *  (or closed) can show every reply it missed, not only the latest. */
  recent?: RecentTurn[];
  /** The current or most recent turn on its own, for the site's records:
   *  `steps` and `costUsd` above are totals across turns. */
  lastTurn?: {
    model: string;
    plan: boolean;
    steps: number;
    costUsd: number;
    changed: number;
    /** The account that sent the message (spend and stats are theirs). */
    by?: string;
  };
}

export interface QueuedTurn {
  id: string;
  prompt: string;
  at: number;
  by?: string;
}

export interface RecentTurn {
  turn: number;
  prompt: string;
  reply: string;
  phase: WorkspacePhase;
  error: string | null;
  changed: string[];
  /** Narration and step titles, as the chat keeps them. */
  timeline: SavedStep[];
  at: number;
}

export type WorkspaceView = Omit<WorkspaceSession, "root" | "owner" | "collaborators">;

const sessions = new Map<string, WorkspaceSession>();
const running = new Map<string, AbortController>();
const settled = new Map<string, Promise<void>>();
let baseDir = DEFAULT_DIR;

// --- persistence ------------------------------------------------------------

const sessionFile = (s: { root: string }) => `${s.root}.json`;
const messagesFile = (s: { root: string }) => `${s.root}.messages.json`;
const previewFile = (s: { root: string }) => `${s.root}.preview.json`;

function writeAtomic(path: string, body: string): void {
  try {
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, body, "utf8");
    renameSync(tmp, path);
  } catch {
    // Disk trouble must not take a run down; the browser keeps its own copy.
  }
}

function persist(session: WorkspaceSession): void {
  writeAtomic(sessionFile(session), JSON.stringify(session));
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

/** Load what survived a restart. A turn that was running did not survive it. */
export function initWorkspaceStore(dir = DEFAULT_DIR): void {
  baseDir = dir;
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    return;
  }
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!/^ws-[a-f0-9]+\.json$/.test(name)) continue;
    const session = readJson<WorkspaceSession>(join(dir, name));
    if (!session?.id) continue;
    if (session.phase === "running") {
      session.phase = "error";
      session.error = STOPPED;
      session.status = "";
      session.turns += 1;
    }
    if (session.preview?.phase === "building") {
      session.preview = { ...session.preview, phase: "error", message: STOPPED };
    }
    sessions.set(session.id, session);
    // Messages that were waiting: each says it did not run (their passes
    // were in the memory of the process that stopped).
    if (session.queue?.length) setTimeout(() => drainQueue(session.id), 0);
  }
}

export function sweepWorkspaces(now = Date.now()): number {
  let removed = 0;
  for (const [id, s] of [...sessions]) {
    if (running.has(id)) continue;
    if (now - s.updatedAt > WORKSPACE_TTL_MS) {
      drop(id);
      removed++;
    }
  }
  const idle = [...sessions.values()]
    .filter((s) => !running.has(s.id))
    .sort((a, b) => a.updatedAt - b.updatedAt);
  while (sessions.size > MAX_WORKSPACES && idle.length > 0) {
    drop(idle.shift()!.id);
    removed++;
  }
  return removed;
}

function drop(id: string): void {
  const s = sessions.get(id);
  sessions.delete(id);
  if (!s) return;
  for (const path of [s.root, sessionFile(s), messagesFile(s), previewFile(s)]) {
    rmSync(path, { recursive: true, force: true });
  }
}

// --- sources ----------------------------------------------------------------

/** Validates a source as the HTTP body describes it. */
export function parseWorkspaceSource(
  raw: unknown,
): { source: WorkspaceSource; files: Record<string, string> } | { error: string } {
  if (!raw || typeof raw !== "object") return { error: "A source is required." };
  const r = raw as Record<string, unknown>;
  const repo = typeof r.repo === "string" ? r.repo.slice(0, 200) : undefined;
  const ref = typeof r.ref === "string" && r.ref ? r.ref.slice(0, 200) : undefined;
  if (r.kind === "blank") return { source: { kind: "blank" }, files: {} };
  if (r.kind === "github") {
    if (!repo || !parseRepo(repo)) return { error: "That is not a GitHub repository." };
    return { source: { kind: "github", repo, ref }, files: {} };
  }
  if (r.kind === "files") {
    if (!r.files || typeof r.files !== "object" || Array.isArray(r.files)) {
      return { error: "The files are required." };
    }
    const files: Record<string, string> = {};
    let bytes = 0;
    for (const [path, content] of Object.entries(r.files as Record<string, unknown>)) {
      if (typeof content !== "string") continue;
      // A folder dragged in from disk often brings its .git with it. Those
      // files configure programs git runs on this host, so they are dropped
      // here as well as refused by the workspace.
      if (isControlPath(path)) continue;
      files[path] = content;
      bytes += content.length;
    }
    if (Object.keys(files).length > MAX_SOURCE_FILES) {
      return { error: `At most ${MAX_SOURCE_FILES} files can be brought in.` };
    }
    if (bytes > MAX_SOURCE_BYTES) {
      return { error: "Those files are larger than the 12 MB a workspace can take in." };
    }
    return { source: { kind: "files", repo, ref }, files };
  }
  return { error: "Unknown source." };
}

/** A public repository, downloaded without a token. */
export async function importPublicRepo(
  repo: string,
  ref?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ files: Record<string, string>; ref: string; fullName: string } | { error: string }> {
  const target = parseRepo(repo);
  if (!target) return { error: "That is not a GitHub repository. Use owner/name or its URL." };
  let branch = ref;
  let fullName = `${target.owner}/${target.name}`;
  if (!branch) {
    const meta = await fetchImpl(`https://api.github.com/repos/${target.owner}/${target.name}`, {
      headers: { accept: "application/vnd.github+json", "user-agent": "DevStation" },
    }).catch(() => null);
    if (meta?.status === 404) {
      return {
        error: `${fullName} was not found. If it is private, connect GitHub and try again.`,
      };
    }
    const body = (await meta?.json().catch(() => null)) as {
      default_branch?: string;
      full_name?: string;
    } | null;
    branch = body?.default_branch || "HEAD";
    fullName = body?.full_name || fullName;
  }
  const res = await fetchImpl(
    `https://codeload.github.com/${target.owner}/${target.name}/tar.gz/${encodeURIComponent(branch)}`,
    { redirect: "follow" },
  ).catch(() => null);
  if (!res || !res.ok) {
    return {
      error: `Could not download ${fullName}${ref ? ` at ${ref}` : ""}. If it is private, connect GitHub and try again.`,
    };
  }
  const read = filesFromArchive(readTarGz(Buffer.from(await res.arrayBuffer())), {
    maxFiles: MAX_SOURCE_FILES,
    maxBytes: MAX_SOURCE_BYTES,
  });
  if ("error" in read) return { error: read.error };
  return { files: read.files, ref: branch === "HEAD" ? "main" : branch, fullName };
}

// --- lifecycle --------------------------------------------------------------

export interface CreateWorkspaceInput {
  owner: string;
  source: WorkspaceSource;
  files?: Record<string, string>;
  /** Where the workspace goes. Defaults to the runner's state directory. */
  stateDir?: string;
  fetchImpl?: typeof fetch;
  /** The project's saved conversation, when it moves to a new machine. */
  memory?: MemoryEntry[];
}

export async function createWorkspace(
  input: CreateWorkspaceInput,
): Promise<{ ok: true; session: WorkspaceSession } | { ok: false; message: string }> {
  sweepWorkspaces();
  let files = input.files ?? {};
  const source: WorkspaceSource = { ...input.source };

  if (source.kind === "github" && Object.keys(files).length === 0) {
    const imported = await importPublicRepo(source.repo ?? "", source.ref, input.fetchImpl);
    if ("error" in imported) return { ok: false, message: imported.error };
    files = imported.files;
    source.repo = imported.fullName;
    source.ref = imported.ref;
  }

  const id = `ws-${randomBytes(9).toString("hex")}`;
  const dir = input.stateDir ?? baseDir;
  const root = join(dir, id);
  mkdirSync(root, { recursive: true });
  const written = materialise(files, root);
  await initLocalRepo(root, source.ref ?? "workspace");

  const now = Date.now();
  const session: WorkspaceSession = {
    id,
    owner: input.owner,
    root,
    source,
    createdAt: now,
    updatedAt: now,
    phase: "idle",
    status: "",
    prompt: "",
    reply: "",
    events: [],
    turns: 0,
    steps: 0,
    costUsd: 0,
    changed: [],
    handoffs: [],
    error: null,
    revision: 0,
    fileCount: written.written,
    preview: { phase: "none", revision: 0, message: null },
  };
  sessions.set(id, session);
  persist(session);
  // A project that already has a conversation carries it to this machine, so
  // the agent picks up where it left off rather than starting from nothing.
  const restored = messagesFromMemory(input.memory ?? []);
  if (restored.length > 0) {
    writeAtomic(messagesFile(session), JSON.stringify(trimHistory(restored)));
  }
  return { ok: true, session };
}

export function getWorkspace(id: string): WorkspaceSession | null {
  return sessions.get(id) ?? null;
}

export function workspaceView(session: WorkspaceSession): WorkspaceView {
  const { root, owner, collaborators, ...rest } = session;
  void root;
  void owner;
  void collaborators;
  return rest;
}

// --- other builders -----------------------------------------------------------
//
// A workspace belongs to the wallet that started it. The owner can add other
// wallets as builders: they talk to the same agent over the same files, see the
// same preview, and can publish. Only the owner changes who is in, and the
// agent still runs one message at a time, whoever sent it.

export const MAX_COLLABORATORS = 10;
const WALLET = /^0x[a-fA-F0-9]{40}$/;

export type WorkspaceRole = "owner" | "builder";

export function workspaceRole(id: string, wallet: string): WorkspaceRole | null {
  const s = sessions.get(id);
  if (!s || !wallet) return null;
  const who = wallet.toLowerCase();
  if (s.owner.toLowerCase() === who) return "owner";
  return (s.collaborators ?? []).includes(who) ? "builder" : null;
}

export function workspaceMembers(id: string): { owner: string; collaborators: string[] } | null {
  const s = sessions.get(id);
  return s ? { owner: s.owner.toLowerCase(), collaborators: [...(s.collaborators ?? [])] } : null;
}

export function setCollaborator(
  id: string,
  by: string,
  wallet: string,
  add: boolean,
): { ok: true; collaborators: string[] } | { ok: false; status: number; message: string } {
  const s = sessions.get(id);
  if (!s) return { ok: false, status: 404, message: "That workspace is gone." };
  if (workspaceRole(id, by) !== "owner") {
    return {
      ok: false,
      status: 403,
      message: "Only the wallet that started this workspace can change who builds on it.",
    };
  }
  if (!WALLET.test(wallet))
    return { ok: false, status: 400, message: "That is not a wallet address." };
  const who = wallet.toLowerCase();
  if (who === s.owner.toLowerCase()) {
    return { ok: false, status: 400, message: "That wallet already owns this workspace." };
  }
  const current = s.collaborators ?? [];
  if (add && !current.includes(who)) {
    if (current.length >= MAX_COLLABORATORS) {
      return {
        ok: false,
        status: 400,
        message: `A workspace can have up to ${MAX_COLLABORATORS} other builders.`,
      };
    }
    s.collaborators = [...current, who];
    // Messages already waiting were sent with the owner's accounts: take
    // them out now, not only when each one starts.
    for (const [key, opts] of queuedOpts) {
      if (key.startsWith(`${id}:`)) queuedOpts.set(key, accountsForNow(s, opts));
    }
    // From now on the owner's turns carry no connected accounts (server.ts).
    // Commands an earlier turn left running may still hold them, and the new
    // builder's commands would run beside them: stop them all.
    const executor = sessionExecutors.get(id);
    if (executor) {
      sessionExecutors.delete(id);
      void executor.dispose().catch(() => undefined);
    }
  } else if (!add) {
    s.collaborators = current.filter((c) => c !== who);
  }
  s.updatedAt = Date.now();
  persist(s);
  return { ok: true, collaborators: [...(s.collaborators ?? [])] };
}

export function workspaceFiles(id: string): Record<string, string> | null {
  const s = sessions.get(id);
  if (!s) return null;
  try {
    return readWorkspace(s.root);
  } catch {
    return null;
  }
}

/** The conversation so far, as the model sees it. Exported for tests. */
export function workspaceMessages(id: string): ProviderMessage[] {
  const s = sessions.get(id);
  if (!s) return [];
  return readJson<ProviderMessage[]>(messagesFile(s)) ?? [];
}

/**
 * A history cut off part way, made safe to send again: provider-only blocks
 * are dropped, and a last batch of tool calls that never got its results is
 * removed (a model refuses a call without a result after it).
 */
export function settledHistory(messages: ProviderMessage[]): ProviderMessage[] {
  const out = messages.map((m) => {
    if (m.role !== "assistant" || !("raw" in m) || !m.raw) return m;
    const { raw: _raw, ...plain } = m;
    return plain as ProviderMessage;
  });
  const answered = new Set(
    out.flatMap((m) => (m.role === "tool" && "toolCallId" in m ? [m.toolCallId] : [])),
  );
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    if (m.role !== "assistant" || !("toolCalls" in m) || !m.toolCalls?.length) continue;
    if (m.toolCalls.every((c) => answered.has(c.id))) break;
    // Keep what it said, without the calls that never ran to the end, and
    // drop any partial results after it.
    out.splice(i, out.length - i, { role: "assistant", content: m.content || "[Stopped here.]" });
    break;
  }
  return out;
}

/** The history to carry to the next message: recent exchanges whole, older
 *  ones condensed rather than dropped (conversation-memory.ts). */
export function trimHistory(
  messages: ProviderMessage[],
  maxChars = MAX_HISTORY_CHARS,
): ProviderMessage[] {
  return condenseHistory(messages, maxChars);
}

export function activeWorkspaces(): number {
  return running.size;
}

export function whenWorkspaceIdle(id: string): Promise<void> {
  return settled.get(id) ?? Promise.resolve();
}

export interface SendOptions {
  context?: string;
  provider?: ModelProvider;
  /** A model picked in the Coding Agent (lib/coding-agent/models.ts). */
  model?: string;
  /** Plan mode: investigate and propose; change nothing. */
  plan?: boolean;
  sandbox?: boolean;
  network?: boolean;
  /** Approve every gated action. Defaults to true when commands run in the
   *  sandbox: there is nobody at the other end of a web page to answer a
   *  permission prompt, and the container is what keeps the machine safe, so
   *  asking only made the agent stop and ask for "shell write access". */
  approve?: boolean;
  /** Tests turn the automatic preview off; it builds through the runner's own
   *  HTTP queue, which is not running under a unit test. */
  preview?: boolean;
  /** Pictures the person attached, as data: URLs: shown to the model and
   *  saved in the workspace under attachments/. */
  images?: string[];
  /** Accounts the person connected (GitHub, Vercel, Netlify, Railway,
   *  Supabase), as the environment variables their tools read. For this turn
   *  only: never written to disk. */
  env?: Record<string, string>;
  /** Where to make model calls: DevStation's proxy and this turn's pass. A
   *  sandbox holds no model key, so this is how a turn reaches a model. */
  proxy?: ProxyTarget;
  /** The account that sent the message. */
  by?: string;
  /** Accounts the person connected that this turn may not use (names). */
  withheld?: string[];
}

export function sendWorkspaceMessage(
  id: string,
  prompt: string,
  opts: SendOptions = {},
): { ok: true; session: WorkspaceSession } | { ok: false; status: number; message: string } {
  const session = sessions.get(id);
  if (!session) return { ok: false, status: 404, message: "That workspace is gone." };
  const text = prompt.trim().slice(0, 20_000);
  if (!text) return { ok: false, status: 400, message: "Say what you want done." };
  startHeartbeat();
  // While a turn runs, a new message waits its turn here, not in a browser:
  // it runs when the turn before ends, whether or not anyone is watching.
  if (running.has(id) || session.phase === "running" || (session.queue?.length ?? 0) > 0) {
    const queue = session.queue ?? [];
    if (queue.length >= MAX_QUEUED) {
      return {
        ok: false,
        status: 429,
        message: `Up to ${MAX_QUEUED} messages can wait for the agent. Send this one when it has caught up.`,
      };
    }
    const item: QueuedTurn = {
      id: `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      prompt: text,
      at: Date.now(),
      ...(opts.by ? { by: opts.by } : {}),
    };
    queuedOpts.set(`${id}:${item.id}`, opts);
    session.queue = [...queue, item];
    session.updatedAt = Date.now();
    persist(session);
    // Nothing running (a turn just ended between checks): start it now.
    if (!running.has(id) && session.phase !== "running") drainQueue(id);
    return { ok: true, session };
  }
  if (running.size >= MAX_RUNNING) {
    return {
      ok: false,
      status: 429,
      message: "The agent is busy with other people's work. Try again in a minute.",
    };
  }
  startTurn(session, text, opts);
  return { ok: true, session };
}

/** Run one message now. The caller has checked nothing else is running. */
/**
 * A turn's options as they may run now: once the project has other builders,
 * the owner's connected accounts stay out of it (they are named as withheld
 * instead), even for a message queued before the builder joined.
 */
export function accountsForNow(session: WorkspaceSession, opts: SendOptions): SendOptions {
  if (!opts.env || !(session.collaborators ?? []).length) return opts;
  const { env, ...rest } = opts;
  return { ...rest, withheld: [...new Set([...(opts.withheld ?? []), ...providersOf(env)])] };
}

function startTurn(session: WorkspaceSession, text: string, given: SendOptions): void {
  const id = session.id;
  const opts = accountsForNow(session, given);
  Object.assign(session, {
    phase: "running" as const,
    status: "Starting",
    turnStartedAt: Date.now(),
    prompt: text,
    reply: "",
    events: [],
    changed: [],
    handoffs: [],
    error: null,
    updatedAt: Date.now(),
  });
  persist(session);

  const controller = new AbortController();
  running.set(id, controller);
  const done = runTurn(session, text, opts, controller.signal).finally(() => {
    // Only this turn's controller: a newer turn may already have started.
    if (running.get(id) === controller) running.delete(id);
    drainQueue(id);
  });
  settled.set(id, done);
}

/** What each waiting message needs to run, by "<workspace>:<queue id>":
 *  in memory only, like the connected accounts it may carry. */
const queuedOpts = new Map<string, SendOptions>();

/** Start the next waiting message, if nothing is running. */
export function drainQueue(id: string): void {
  const session = sessions.get(id);
  if (!session || running.has(id) || session.phase === "running") return;
  const next = session.queue?.[0];
  if (!next) return;
  if (running.size >= MAX_RUNNING) {
    setTimeout(() => drainQueue(id), 5_000).unref?.();
    return;
  }
  session.queue = session.queue!.slice(1);
  const key = `${id}:${next.id}`;
  const opts = queuedOpts.get(key);
  queuedOpts.delete(key);
  if (!opts) {
    // Its pass was lost (the machine restarted while it waited): say so
    // where the reply would be, and go on with the rest.
    Object.assign(session, {
      prompt: next.prompt,
      reply: "",
      events: [],
      changed: [],
      phase: "error" as const,
      error:
        "This message was waiting while the project's machine restarted, so it did not run. Send it again.",
      turns: session.turns + 1,
      updatedAt: Date.now(),
    });
    remember(session);
    persist(session);
    drainQueue(id);
    return;
  }
  startTurn(session, next.prompt, opts);
}

/** Take a waiting message back out before it runs. */
export function unqueueMessage(id: string, queueId: string): boolean {
  const session = sessions.get(id);
  if (!session?.queue?.some((q) => q.id === queueId)) return false;
  session.queue = session.queue.filter((q) => q.id !== queueId);
  queuedOpts.delete(`${id}:${queueId}`);
  session.updatedAt = Date.now();
  persist(session);
  return true;
}

/** Keep a finished turn for a browser that was away to catch up on. */
function remember(session: WorkspaceSession): void {
  const entry: RecentTurn = {
    turn: session.turns,
    prompt: session.prompt,
    reply: session.reply,
    phase: session.phase,
    error: session.error,
    changed: session.changed.slice(0, 200),
    timeline: compactTimeline(session.events),
    at: Date.now(),
  };
  session.recent = [...(session.recent ?? []).filter((r) => r.turn !== entry.turn), entry].slice(
    -MAX_RECENT,
  );
}

// The heartbeat: while a machine has work (a turn running or messages
// waiting), it checks in with the site every few minutes with that work's
// passes. The passes are renewed and the machine kept up, so the work goes on
// with every browser closed, and stops being renewed when it ends.
const activeProxies = new Map<string, ProxyProvider>();
let beating: ReturnType<typeof setInterval> | null = null;

function startHeartbeat(): void {
  if (beating) return;
  beating = setInterval(() => void beat(), HEARTBEAT_MS);
  beating.unref?.();
}

export async function beat(): Promise<void> {
  for (const [id, session] of sessions) {
    const live = activeProxies.get(id);
    if (live && running.has(id)) await live.heartbeat();
    for (const q of session.queue ?? []) {
      const opts = queuedOpts.get(`${id}:${q.id}`);
      if (opts?.proxy) await heartbeat(opts.proxy);
    }
  }
}

export function cancelWorkspace(id: string): boolean {
  const controller = running.get(id);
  const session = sessions.get(id);
  if (!controller || !session) return false;
  // Stop means stop: what was waiting behind this turn goes too.
  for (const q of session.queue ?? []) queuedOpts.delete(`${id}:${q.id}`);
  session.queue = [];
  controller.abort();
  session.status = "Stopping";
  session.updatedAt = Date.now();
  persist(session);
  return true;
}

/**
 * This runner is itself a disposable machine that belongs to one project (a
 * Vercel Sandbox, see src/lib/orchestrator): the machine is the isolation, so
 * the agent's commands run on it directly, with the internet, and nobody is
 * asked to approve each one.
 */
export function isolatedHost(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.DEVSTATION_ISOLATED_HOST === "1";
}

export const ISOLATED_HOST_ADDENDUM = `

Your commands run on a machine of your own, made for this project and nothing else: an Ubuntu VM with internet access and sudo. Install what you need (npm, pip, sudo apt-get, or the language's own tools), clone repositories, download SDKs, call APIs and run servers, as you would on your own computer. The workspace is the current directory and is kept between messages.`;

// --- attached pictures -----------------------------------------------------------

const IMAGE_URL = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=]+)$/;

/** Only well-formed pictures, at most four, each under 3 MB of text. */
export function cleanImages(images: unknown): string[] | undefined {
  if (!Array.isArray(images)) return undefined;
  const ok = images
    .filter((i): i is string => typeof i === "string" && i.length < 3_000_000 && IMAGE_URL.test(i))
    .slice(0, 4);
  return ok.length ? ok : undefined;
}

/** Save the pictures into the workspace and tell the agent where they are. */
function saveAttachments(root: string, images: string[] | undefined): string {
  if (!images?.length) return "";
  const dir = join(root, "attachments");
  const saved: string[] = [];
  try {
    mkdirSync(dir, { recursive: true });
    const stamp = Date.now().toString(36);
    images.forEach((url, i) => {
      const m = IMAGE_URL.exec(url);
      if (!m) return;
      const name = `image-${stamp}-${i + 1}.${m[1] === "jpeg" ? "jpg" : m[1]}`;
      writeFileSync(join(dir, name), Buffer.from(m[2], "base64"));
      saved.push(`attachments/${name}`);
    });
  } catch {
    // The model still sees them; only the copies are missing.
  }
  return saved.length
    ? `\n\n(The person attached ${saved.length} image(s), which you can see, also saved as ${saved.join(", ")}.)`
    : "";
}

// --- connected accounts --------------------------------------------------------

/** The variables a connected account may set, and what they open. Anything
 *  else in a request is dropped. */
export const CONNECTOR_VARS: Record<string, string> = {
  GH_TOKEN:
    "GitHub: the gh CLI and git over HTTPS (install gh with sudo apt-get install -y gh if it is missing)",
  GITHUB_TOKEN: "GitHub, for tools that read GITHUB_TOKEN",
  VERCEL_TOKEN:
    "Vercel: npx vercel --token $VERCEL_TOKEN (deploy, env, domains), or the REST API with Authorization: Bearer $VERCEL_TOKEN",
  VERCEL_TEAM_ID:
    "Vercel team: add --scope $VERCEL_TEAM_ID to vercel commands and ?teamId=$VERCEL_TEAM_ID to REST calls",
  NETLIFY_AUTH_TOKEN: "Netlify: npx netlify-cli (reads NETLIFY_AUTH_TOKEN)",
  RAILWAY_API_TOKEN:
    "Railway: npx @railway/cli (reads RAILWAY_API_TOKEN), or the GraphQL API at https://backboard.railway.com/graphql/v2 with Authorization: Bearer $RAILWAY_API_TOKEN",
  SUPABASE_ACCESS_TOKEN:
    "Supabase: npx supabase (reads SUPABASE_ACCESS_TOKEN), or the Management API at https://api.supabase.com/v1 with Authorization: Bearer $SUPABASE_ACCESS_TOKEN (POST /v1/projects/{ref}/database/query runs SQL)",
};

export function connectorEnv(env: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env ?? {})) {
    if (k in CONNECTOR_VARS && typeof v === "string" && v.length > 0 && v.length < 4000) out[k] = v;
  }
  return out;
}

/** Tell the agent which accounts it may act as, and how. */
/** Which provider each connector variable belongs to. */
const VAR_PROVIDER: Record<string, string> = {
  GH_TOKEN: "GitHub",
  GITHUB_TOKEN: "GitHub",
  VERCEL_TOKEN: "Vercel",
  VERCEL_TEAM_ID: "Vercel",
  NETLIFY_AUTH_TOKEN: "Netlify",
  RAILWAY_API_TOKEN: "Railway",
  SUPABASE_ACCESS_TOKEN: "Supabase",
};

/** The providers a set of connector variables stands for, once each. */
export function providersOf(env: Record<string, string> | undefined): string[] {
  return [
    ...new Set(
      Object.keys(connectorEnv(env))
        .map((k) => VAR_PROVIDER[k])
        .filter(Boolean),
    ),
  ];
}

export function connectorsNote(
  env: Record<string, string> | undefined,
  withheld: string[] = [],
): string {
  const set = Object.keys(connectorEnv(env));
  if (set.length === 0) {
    const names = [...new Set(withheld)].filter((n) => /^[A-Za-z ]{2,20}$/.test(n));
    if (names.length === 0) return "";
    return `

The person has connected ${names.join(", ")} to their DevStation account, but those accounts are not available in this project: it is shared with other builders (or was sent by someone other than its owner), and an account's access is never handed to a machine others can work in. So there are no tokens for them in your environment. If the work needs one, say exactly that: the owner can use it from a project of their own, or remove the other builders from this one. Do not say the accounts are not connected.`;
  }
  const lines = set.filter((k) => k !== "GITHUB_TOKEN").map((k) => `- ${CONNECTOR_VARS[k]}`);
  return `

The person connected these accounts. Their tokens are already in your shell's environment, so the tools below act as the person, with their permissions:
${lines.join("\n")}
Use them when the work calls for it (pushing to their repositories, deploying, reading their projects). Say what you are about to do on an account before you do it, never print a token or write one into a file, and do not delete or overwrite anything on their accounts unless they asked for exactly that.`;
}

/** Every command this turn runs gets the connected accounts' variables. */
function withEnv(executor: Executor, env: Record<string, string>): Executor {
  if (Object.keys(env).length === 0) return executor;
  return {
    ...executor,
    run: (command, o) => executor.run(command, { ...o, env: { ...env, ...o.env } }),
    ...(executor.start
      ? { start: (command, o) => executor.start!(command, { ...o, env: { ...env, ...o.env } }) }
      : {}),
  };
}

/** One host executor per workspace on an isolated host, kept across turns. */
const sessionExecutors = new Map<string, Executor>();
function sessionExecutor(id: string): Executor {
  let executor = sessionExecutors.get(id);
  if (!executor) {
    executor = hostExecutor();
    sessionExecutors.set(id, executor);
  }
  return executor;
}

/**
 * Whether a gated action may go ahead with nobody there to ask. In the
 * project's own machine almost everything may: the machine is the isolation.
 * What reaches the person's real money or accounts may not, unless the
 * message they sent asks for exactly that kind of thing: moving funds,
 * deleting stored records or the project, and transactions on a mainnet.
 * Refused, the agent is told why and asks with ask_user, and the person's
 * answer is the next message.
 */
export function personApproves(
  request: Pick<ApprovalRequest, "operation" | "input">,
  prompt: string,
): boolean {
  const op = request.operation;
  const said = (re: RegExp) => re.test(prompt);
  if (op.startsWith("funds.transfer")) return said(/\b(send|transfer|pay|withdraw|move)\b/i);
  if (/^database\.(delete|drop|truncate)/.test(op))
    return said(/\b(delete|drop|truncate|wipe|erase|remove)\b/i);
  if (op.startsWith("project.delete")) return said(/\bdelete\b/i);
  if (op.startsWith("chain.transact")) {
    const command = String(request.input?.command ?? "");
    return !spendsRealMoney(command) || said(/\bmain\s?net\b/i);
  }
  return true;
}

/**
 * Whether an on-chain command may spend real money. It fails safe: a command
 * counts as mainnet unless it plainly names a test network or a local chain,
 * and naming a mainnet anywhere wins. Guessing mainnet from a list of RPC
 * hosts missed most of them (eth.drpc.org, 1rpc.io/eth, --network ethereum).
 */
export function spendsRealMoney(command: string): boolean {
  if (MAINNET.test(command)) return true;
  return !(TESTNET.test(command) || LOCAL.test(command));
}

/** Names, hosts and chain ids that mean real money. */
const MAINNET =
  /--chain(-id)?[= ](1|10|56|137|250|324|1990|8453|42161|43114|59144|534352)\b|main\s?net|--network[= ](ethereum|eth|polygon|matic|bsc|binance|arbitrum|optimism|base|avalanche|avax|linea|scroll|zksync|fantom|gnosis)\b/i;

/** Test networks: by name, or by chain id. */
const TESTNET =
  /testnet|sepolia|holesky|hoodi|goerli|amoy|mumbai|fuji|chapel|devnet|--chain(-id)?[= ](11155111|17000|560048|80002|84532|421614|11155420|43113|97|59141|534351|300|1983)\b/i;

/** A chain on this machine (anvil, hardhat's own node). */
const LOCAL =
  /localhost|127\.0\.0\.1|0\.0\.0\.0|--network[= ](hardhat|localhost|anvil)\b|--chain(-id)?[= ]31337\b/i;

export function workspaceNetworkEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.DEVSTATION_WORKSPACE_NETWORK ?? "on").toLowerCase() !== "off";
}

/** The orchestrator's fundWallet for a turn whose model calls go through
 *  DevStation (it holds the pass the site checks); none otherwise. */
function fundingFor(
  proxy: ProxyProvider | null,
  target: ProxyTarget | undefined,
): { fundWallet?: (address: string) => Promise<string> } {
  if (!proxy || !target) return {};
  return {
    fundWallet: (address: string) => fundDeployer({ url: target.url, token: proxy.token }, address),
  };
}

export const WORKSPACE_ADDENDUM = `

You are running in DevStation's web console rather than a terminal. The person talks to you in a chat that sits beside a live preview and a file browser, and the workspace persists between their messages, so build on what is already there.

- Not every message is work on the project. Answer questions, explain, research and advise in the chat; change the workspace only when that is what is asked.
- Anything can be built here: web apps, smart contracts, scripts, APIs, libraries, command-line tools. Scaffold, install, build and test from the shell as you would on your own machine.
- To use an MCP server, add it to .mcp.json at the project root, as {"mcpServers": {"name": {"command": "npx", "args": ["-y", "<package>"], "env": {}}}}; its tools appear from the next message, named for the server.
- Smart contracts: write and test them locally first (forge test, or the Hardhat tests); Foundry (forge, cast, anvil) is normally installed already, so check with forge --version before installing it. Deploy to QIE Testnet (chain id 1983, RPC https://rpc1testnet.qie.digital, explorer https://testnet.qie.digital) unless the person names another network. To deploy, call create_wallet: it gives this workspace's deployer wallet and DevStation funds it with test QIE on QIE Testnet straight away, so go on and deploy without asking the person for funds. Only when create_wallet says the funding failed, or for any other network, tell the person the address, the network and where to get funds, and wait for them; check the balance with onchain (cast balance $DEPLOYER_ADDRESS --rpc-url …) before deploying. Deploy with onchain (forge create … --private-key $DEPLOYER_PRIVATE_KEY --broadcast, forge script … --broadcast, or npx hardhat run … --network …, with the config reading process.env.DEPLOYER_PRIVATE_KEY), then report the contract address, the transaction and the explorer link. Testnets unless the person asks for a mainnet in so many words. Never print, write into a file or commit the private key.
- QIE Mainnet: when the person asks for mainnet, use it throughout (chain id 1990, RPC https://rpc5mainnet.qie.digital, explorer https://mainnet.qie.digital) and call create_wallet {"network": "mainnet"}. Explain funding as the result says, in plain words for someone new to crypto, and wait for them. Do not offer QIE Testnet, test QIE or a faucet as an alternative, and do not suggest testnet steps afterwards: they chose mainnet.
- Browsers: the screenshot tool has Chromium ready. If a project installs Playwright itself and it reports that Ubuntu 26.04 is not supported, run the install with PLAYWRIGHT_HOST_PLATFORM_OVERRIDE=ubuntu24.04-x64.
- When the work has a web front end, make it previewable: either a static index.html at the project root, or a package.json whose \`npm run build\` writes a static site (Vite to dist/ is the simplest; a Next.js app needs output: "export", which writes out/). DevStation builds and shows the preview after your turn; an app that only runs on a server has no static preview, so say so instead of reshaping it.
- Verify before you finish: run the build or the tests.
- Publishing: when the person asked for the app to be published, put live or hosted, call publish_app once it builds, without asking again; DevStation then publishes it. Pick a short name of 2 or 3 plain words (under 20 characters, lowercase, hyphens), such as guestbook or qie-guestbook, never the whole request. Its address is https://<name>.${APPS_DOMAIN}; give that exact link and no other domain.
- Pushing to GitHub, publishing and pull requests: when the person has connected GitHub (GH_TOKEN is set; see the connected accounts below), use git and gh with it yourself, after saying what you will push where. Without it, call push_to_github, publish_app or open_pull_request; they confirm with a button and their own account carries it out.
- End each turn with a short, plain summary of what you did and what they can do next.`;

async function runTurn(
  session: WorkspaceSession,
  prompt: string,
  opts: SendOptions,
  signal: AbortSignal,
): Promise<void> {
  let executor: Executor | null = null;
  let mcp: McpHub | null = null;
  let memory: MemoryStore | null = null;
  let proxy: ProxyProvider | null = null;
  /** Spend so far this turn, from the usage events. */
  let spentSoFar = 0;
  // The conversation as it stood at the last step, so a turn that fails or
  // is stopped part way keeps what it did in the history the next one reads.
  let lastMessages: ProviderMessage[] | null = null;
  /** Reasoning since the last step, for the status line's count. */
  let thinkingChars = 0;
  let lastWrite = 0;
  const touch = (patch: Partial<WorkspaceSession>, force = false) => {
    Object.assign(session, patch, { updatedAt: Date.now() });
    if (force || Date.now() - lastWrite > 1000) {
      lastWrite = Date.now();
      persist(session);
    }
  };
  const finish = (patch: Partial<WorkspaceSession>) => {
    let fileCount = session.fileCount;
    try {
      fileCount = Object.keys(readWorkspace(session.root)).length;
    } catch {
      /* keep the last count */
    }
    touch(
      {
        status: "",
        turns: session.turns + 1,
        revision: session.revision + 1,
        fileCount,
        ...patch,
      },
      true,
    );
  };

  try {
    // A preview build installs and builds in this same folder: wait for it,
    // so the agent's own installs never run alongside it.
    const building = previewBuilds.get(session.id);
    if (building) {
      touch({ status: "Waiting for the preview build to finish" });
      await building.catch(() => undefined);
    }
    const chosen: { provider: ModelProvider } | { problem: string } = opts.provider
      ? { provider: opts.provider }
      : opts.proxy
        ? { provider: new ProxyProvider(opts.proxy, opts.model ?? "auto") }
        : providerForModel(opts.model);
    if ("problem" in chosen) {
      finish({ phase: "error", error: chosen.problem });
      return;
    }
    const provider = chosen.provider;
    proxy = provider instanceof ProxyProvider ? provider : null;
    if (proxy) activeProxies.set(session.id, proxy);

    const wantSandbox = opts.sandbox ?? sandboxEnabled();
    const network = opts.network ?? workspaceNetworkEnabled();
    // On the project's own machine, background commands (a dev server the
    // agent started) outlive the turn, so the next message can still use
    // them; the machine itself is what ends them when it sleeps.
    const base = isolatedHost() ? sessionExecutor(session.id) : hostExecutor();
    executor = withEnv(base, connectorEnv(opts.env));
    session.lastTurn = {
      model: opts.model ?? "auto",
      plan: opts.plan === true,
      steps: 0,
      costUsd: 0,
      changed: 0,
      ...(opts.by ? { by: opts.by } : {}),
    };
    if (wantSandbox) {
      touch({ status: "Preparing the sandbox" });
      const problem = readinessProblem(await sandboxReadiness());
      if (problem) {
        finish({
          phase: "error",
          error: `This runner cannot isolate the agent, so nothing was run. ${problem}`,
        });
        return;
      }
      // The connected accounts go to the container's commands as well.
      executor = withEnv(
        sandboxExecutor({ workspace: session.root, network }),
        connectorEnv(opts.env),
      );
    }

    // MCP servers the project configures (.mcp.json at its root). Only on a
    // machine of its own: there the VM is the boundary, so starting the
    // project's servers needs no separate trust step.
    if (isolatedHost()) {
      try {
        const config = loadConfig(session.root, "", { trustProject: true });
        if (Object.keys(config.mcpServers).length > 0) {
          touch({ status: "Starting the project's MCP servers" });
          mcp = await McpHub.start(config);
        }
      } catch {
        mcp = null;
      }
    }

    const embeddings = embeddingsFromEnv();
    try {
      memory = openStore(session.root);
      await indexWorkspace(session.root, { store: memory, embeddings });
    } catch {
      memory = null;
    }

    touch({ status: "Thinking" });
    const personTools = ["push_to_github", "publish_app"];
    if (session.source.repo) personTools.push("open_pull_request");
    const context = opts.context ? `\n\n${opts.context.slice(0, 2000)}` : "";
    const sandboxNote =
      executor.kind === "sandbox"
        ? network
          ? SANDBOX_NETWORK_ADDENDUM
          : SANDBOX_ADDENDUM
        : isolatedHost()
          ? ISOLATED_HOST_ADDENDUM
          : "";
    const repoNote = session.source.repo
      ? `\n\nThis workspace is ${session.source.repo}${session.source.ref ? ` at ${session.source.ref}` : ""}.`
      : "";

    const result = await new Orchestrator({
      onProgress: (snapshot) => {
        lastMessages = snapshot.messages;
      },
      executor,
      provider,
      // Test QIE for the deployer wallet, from DevStation's drip with this
      // turn's pass (renewed by the heartbeat, so read at call time).
      ...fundingFor(proxy, opts.proxy),
      workspace: new Workspace(session.root, { allowMcpConfig: isolatedHost() }),
      signal,
      maxSteps: MAX_STEPS(),
      maxMs: MAX_MS(),
      taskId: `${session.id}-${session.turns + 1}`,
      projectId: session.id,
      memory,
      embeddings,
      systemAddendum:
        sandboxNote +
        WORKSPACE_ADDENDUM +
        connectorsNote(opts.env, opts.withheld) +
        repoNote +
        context +
        (opts.plan ? PLAN_MODE_ADDENDUM : ""),
      // Plan mode: tools that would change anything are refused, whatever
      // the model asks for.
      ...(opts.plan ? { readOnly: true } : {}),
      offerPersonTools: personTools,
      mcp,
      // Without an approver every gated action is refused, which in a web
      // conversation meant no installs, no builds and no scaffolding at all.
      ...((opts.approve ?? (executor.kind === "sandbox" || isolatedHost()))
        ? {
            autonomy: "autonomous" as const,
            requestApproval: async (request: ApprovalRequest) => personApproves(request, prompt),
          }
        : {}),
      secrets: [
        ...Object.values(connectorEnv(opts.env)),
        ...(opts.proxy ? [opts.proxy.token] : []),
      ],
      // What the status line says follows what is happening: the model's
      // reasoning (with how far it has got), its words as they stream, the
      // step it is running, and back to thinking when a step ends.
      onDelta: (chunk) => touch({ reply: session.reply + chunk, status: "Writing", thinking: 0 }),
      onThinking: (chars) => {
        thinkingChars += chars;
        touch({ status: "Thinking", thinking: Math.round(thinkingChars / 4) });
      },
      onEvent: (event) => {
        session.events.push(event);
        if (session.events.length > MAX_EVENTS) {
          session.events.splice(0, session.events.length - MAX_EVENTS);
        }
        if (event.kind === "usage" && typeof event.detail?.costUsd === "number") {
          spentSoFar = event.detail.costUsd;
        }
        if (event.kind === "step.started") thinkingChars = 0;
        if (event.kind === "step.completed" || event.kind === "step.failed") {
          // The step is over: the model is reading its result and deciding.
          thinkingChars = 0;
          touch({ status: "Thinking", thinking: 0 });
        } else if (event.kind !== "usage" && event.kind !== "narration") {
          touch({ status: event.message.slice(0, 200), thinking: 0 });
        }
        if (
          event.tool === "run_shell" ||
          event.tool === "stop_shell" ||
          event.tool === "shell_output"
        ) {
          session.jobs = executor?.running?.() ?? session.jobs;
        }
        if (event.kind === "step.completed" && event.tool && LIVE_TOOLS.has(event.tool)) {
          scheduleLivePreview(session);
        }
      },
    }).run(
      prompt + saveAttachments(session.root, opts.images),
      workspaceMessages(session.id),
      opts.images,
    );

    writeAtomic(messagesFile(session), JSON.stringify(trimHistory(result.messages)));
    session.lastTurn = {
      model: opts.model ?? "auto",
      plan: opts.plan === true,
      steps: result.steps,
      costUsd: result.costUsd,
      changed: result.filesChanged.length,
      ...(opts.by ? { by: opts.by } : {}),
    };
    finish({
      phase: signal.aborted ? "cancelled" : "idle",
      reply: result.summary || session.reply,
      steps: session.steps + result.steps,
      costUsd: session.costUsd + result.costUsd,
      changed: result.filesChanged,
      handoffs: result.handoffs,
    });
    // The turn is over, so it no longer counts as running. The preview refuses
    // to start while a turn runs, and this line used to come first, which
    // meant no preview was ever built automatically.
    if (running.get(session.id)?.signal === signal) running.delete(session.id);
    // A plan changes nothing, so there is nothing new to build.
    if (!signal.aborted && opts.preview !== false && !opts.plan) startWorkspacePreview(session.id);
  } catch (error) {
    // What the turn spent before it failed still counts.
    if (session.lastTurn) session.lastTurn.costUsd = spentSoFar;
    // And what it did is remembered: the next message would otherwise start
    // with no memory of the steps that changed the files.
    if (lastMessages) {
      try {
        writeAtomic(
          messagesFile(session),
          JSON.stringify(trimHistory(settledHistory(lastMessages))),
        );
      } catch {
        /* the files are what matter; the history is best effort */
      }
    }
    finish({
      phase: signal.aborted ? "cancelled" : "error",
      error: signal.aborted ? null : error instanceof Error ? error.message : String(error),
    });
  } finally {
    if (activeProxies.get(session.id) === proxy) activeProxies.delete(session.id);
    if (session.phase !== "running") remember(session);
    memory?.close();
    if (!isolatedHost()) await executor?.dispose();
    session.jobs = executor?.running?.() ?? 0;
    persist(session);
    mcp?.stop();
    // The site's record of the turn, whoever is or is not watching.
    if (proxy && session.lastTurn && session.phase !== "running") {
      void proxy.reportTurn({
        workspace: session.id,
        turn: session.turns,
        phase: session.phase === "idle" || session.phase === "cancelled" ? session.phase : "error",
        steps: session.lastTurn.steps,
        costUsd: session.lastTurn.costUsd,
        changed: session.lastTurn.changed,
        plan: session.lastTurn.plan,
      });
    }
  }
}

// --- preview ----------------------------------------------------------------

export type PreviewPlan =
  | { kind: "build"; dir: string; outDir: string }
  | { kind: "static"; dir: string }
  | { kind: "none"; reason: string };

const PREFERRED_DIRS = ["app", "web", "frontend", "client", "site", "www", "ui"];

/** Where the previewable part of a project is, and how to get static files out
 *  of it. The root first, then a conventional front-end folder. */
export function previewPlan(files: Record<string, string>): PreviewPlan {
  const topDirs = new Set<string>();
  for (const path of Object.keys(files)) {
    const [first, ...rest] = path.split("/");
    if (rest.length === 1 && (rest[0] === "package.json" || rest[0] === "index.html")) {
      topDirs.add(first);
    }
  }
  const ordered = [
    "",
    ...PREFERRED_DIRS.filter((d) => topDirs.has(d)).map((d) => `${d}/`),
    ...[...topDirs]
      .filter((d) => !PREFERRED_DIRS.includes(d))
      .sort()
      .map((d) => `${d}/`),
  ];

  for (const dir of ordered) {
    const pkgRaw = files[`${dir}package.json`];
    if (pkgRaw !== undefined) {
      let build = "";
      try {
        const pkg = JSON.parse(pkgRaw) as { scripts?: Record<string, string> };
        build = pkg.scripts?.build ?? "";
      } catch {
        build = "";
      }
      if (build) {
        const outDir = /react-scripts/.test(build)
          ? "build"
          : /\bnext\b/.test(build)
            ? "out"
            : "dist";
        return { kind: "build", dir, outDir };
      }
    }
    if (`${dir}index.html` in files) return { kind: "static", dir };
  }
  return {
    kind: "none",
    reason:
      "Nothing here has a web page to show: no index.html and no package.json with a build script. The work is in the Files tab.",
  };
}

function under(files: Record<string, string>, dir: string): Record<string, string> {
  if (!dir) return { ...files };
  const out: Record<string, string> = {};
  for (const [path, content] of Object.entries(files)) {
    if (path.startsWith(dir)) out[path.slice(dir.length)] = content;
  }
  return out;
}

/** Folders that hold nothing a preview build needs: installs, history and
 *  earlier build output. */
const PREVIEW_SKIP = new Set([
  "node_modules",
  ".git",
  ".agent",
  ".devstation",
  "dist",
  "build",
  ".next",
  ".turbo",
]);
const MAX_ASSET_BYTES = 1024 * 1024;

const previewAssetsFile = (s: { root: string }) => `${s.root}.preview-assets.json`;

/**
 * The files readWorkspace leaves out because they are not text -- images,
 * fonts, icons -- as base64, keyed by path under `dir`.
 *
 * A preview used to be built from the text files alone, so a project that
 * imports ./assets/hero.png, as the Vite template does, failed with "Could not
 * resolve" however correct its code was.
 */
export function readBinaryFiles(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string) => {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of entries) {
      if (item.isSymbolicLink()) continue;
      const full = join(current, item.name);
      if (item.isDirectory()) {
        if (!PREVIEW_SKIP.has(item.name)) walk(full);
        continue;
      }
      if (!item.isFile()) continue;
      try {
        if (statSync(full).size > MAX_ASSET_BYTES) continue;
        const bytes = readFileSync(full);
        // The same test readWorkspace uses, so every file lands on exactly one side.
        if (!looksBinary(bytes)) continue;
        out[relative(dir, full).split(sep).join("/")] = bytes.toString("base64");
      } catch {
        // A file that vanished mid-walk is not a failed preview.
      }
    }
  };
  walk(dir);
  return out;
}

export function previewDist(id: string): Record<string, string> | null {
  const s = sessions.get(id);
  if (!s) return null;
  return readJson<Record<string, string>>(previewFile(s));
}

/** The preview's images and fonts, as base64, beside previewDist's text. */
/** A screenshot the agent took, as a small JPEG in base64, for the chat. */
export function workspaceShot(id: string, name: string): string | null {
  const s = sessions.get(id);
  if (!s || !/^shot-[a-z0-9]+-\d+$/.test(name)) return null;
  try {
    return readFileSync(join(s.root, ".devstation", "shots", `${name}.jpg`)).toString("base64");
  } catch {
    return null;
  }
}

/** A file the agent shared in the chat (share_file), to stream. */
export function workspaceMedia(id: string, mediaId: string): ReturnType<typeof sharedFile> {
  const s = sessions.get(id);
  return s ? sharedFile(s.root, mediaId) : null;
}

/** What the preview's images and fonts may add to one response: the host
 *  caps a response at 4.5 MB, and the text of the app comes first. */
const MAX_ASSET_RESPONSE = 3_000_000;

/** For publishing: every asset, up to this much (a site is not a response
 *  to a browser, so the 4.5 MB limit does not apply). */
export const MAX_ASSETS_PUBLISH = 60_000_000;

export function previewAssets(id: string, max = MAX_ASSET_RESPONSE): Record<string, string> {
  const s = sessions.get(id);
  if (!s) return {};
  const all = readJson<Record<string, string>>(previewAssetsFile(s)) ?? {};
  const out: Record<string, string> = {};
  let size = 0;
  // Smallest first, so one huge video does not crowd out every icon.
  for (const [path, data] of Object.entries(all).sort((a, b) => a[1].length - b[1].length)) {
    if (size + data.length > max) continue;
    size += data.length;
    out[path] = data;
  }
  return out;
}

/** Builds in progress per workspace, and those asked for again meanwhile. */
const previewBuilds = new Map<string, Promise<void>>();
const rebuildWanted = new Set<string>();

export function startWorkspacePreview(
  id: string,
  buildImpl: typeof buildViaSelf = buildViaSelf,
): { ok: true; session: WorkspaceSession } | { ok: false; status: number; message: string } {
  const session = sessions.get(id);
  if (!session) return { ok: false, status: 404, message: "That workspace is gone." };
  if (session.preview.phase === "building") {
    // Asked again while a build runs (a newer turn finished): build again when
    // this one ends, so the preview never stays on older code.
    rebuildWanted.add(id);
    return { ok: true, session };
  }
  if (running.has(id)) {
    return {
      ok: false,
      status: 409,
      message: "The agent is still working. The preview builds when it finishes.",
    };
  }

  const files = workspaceFiles(id) ?? {};
  const plan = previewPlan(files);
  const revision = session.revision;
  const set = (preview: WorkspaceSession["preview"]) => {
    session.preview = preview;
    session.updatedAt = Date.now();
    persist(session);
  };

  if (plan.kind === "none") {
    set({ phase: "unsupported", revision, message: plan.reason });
    return { ok: true, session };
  }
  if (plan.kind === "static") {
    writeAtomic(previewFile(session), JSON.stringify(under(files, plan.dir)));
    writeAtomic(
      previewAssetsFile(session),
      JSON.stringify(readBinaryFiles(join(session.root, plan.dir))),
    );
    set({ phase: "ready", revision, message: null });
    return { ok: true, session };
  }

  // On a machine of its own the project is built where it is, with its real
  // toolchain and network, rather than sent to a container queue that is not
  // there.
  if (isolatedHost() && buildImpl === buildViaSelf) {
    set({ phase: "building", revision, message: "Installing and building" });
    rebuildWanted.delete(id);
    const build = buildInPlace(join(session.root, plan.dir), plan.outDir).then((outcome) => {
      if (sessions.get(id) !== session) return;
      if (outcome.ok && outcome.dist && Object.keys(outcome.dist).length > 0) {
        writeAtomic(previewFile(session), JSON.stringify(outcome.dist));
        writeAtomic(previewAssetsFile(session), JSON.stringify(outcome.distBinary ?? {}));
        set({ phase: "ready", revision, message: null });
      } else {
        set({ phase: "error", revision, message: outcome.message });
      }
    });
    // A turn waits for this before it starts (the build runs in the same
    // folder), and a newer revision asked for meanwhile gets its own build.
    previewBuilds.set(
      id,
      build.finally(() => {
        previewBuilds.delete(id);
        if (
          sessions.get(id) === session &&
          !running.has(id) &&
          (rebuildWanted.has(id) || session.revision !== revision)
        ) {
          rebuildWanted.delete(id);
          startWorkspacePreview(id, buildImpl);
        }
      }),
    );
    return { ok: true, session };
  }

  let project = under(files, plan.dir);
  const binary = readBinaryFiles(join(session.root, plan.dir));
  const binaryBytes = Object.values(binary).reduce((n, c) => n + Math.floor((c.length * 3) / 4), 0);
  const binaryCount = Object.keys(binary).length;
  const size = (f: Record<string, string>) =>
    Object.values(f).reduce((n, c) => n + c.length, 0) + binaryBytes;
  const count = (f: Record<string, string>) => Object.keys(f).length + binaryCount;
  // Lockfiles are the largest thing in most projects and npm installs without
  // one, so they go first when a project is over the build limits.
  if (size(project) > LIMITS.maxInputBytes || count(project) > LIMITS.maxFiles) {
    project = Object.fromEntries(
      Object.entries(project).filter(
        ([p]) => !/(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/.test(p),
      ),
    );
  }
  if (size(project) > LIMITS.maxInputBytes || count(project) > LIMITS.maxFiles) {
    set({
      phase: "unsupported",
      revision,
      message: `This project is too large to build a preview here (${LIMITS.maxFiles} files and 2 MB at most). Download it to run it locally.`,
    });
    return { ok: true, session };
  }

  set({ phase: "building", revision, message: "Installing and building" });
  void buildImpl(project, plan.outDir, binary).then((outcome) => {
    if (sessions.get(id) !== session) return;
    if (outcome.ok && outcome.dist && Object.keys(outcome.dist).length > 0) {
      writeAtomic(previewFile(session), JSON.stringify(outcome.dist));
      writeAtomic(previewAssetsFile(session), JSON.stringify(outcome.distBinary ?? {}));
      set({ phase: "ready", revision, message: null });
    } else {
      set({ phase: "error", revision, message: outcome.message });
    }
  });
  return { ok: true, session };
}

// --- live preview -------------------------------------------------------------
//
// While the agent works, the preview follows it: a plain site is re-read after
// each change, and a project with a build step picks up the agent's own build
// output whenever it runs one. Nothing is built here mid-run (that would race
// the agent's own commands); the full build still runs when the turn ends.

const LIVE_TOOLS = new Set([
  "write_file",
  "edit_file",
  "run_shell",
  "run_build",
  "run_tests",
  "install_dependency",
]);
const LIVE_DELAY_MS = 2000;
/** Above this many files, reading them all after every change costs more than
 *  a live preview is worth; the full preview still builds when the turn ends. */
const LIVE_MAX_FILES = 3000;
const liveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const liveShown = new Map<string, string>();

function scheduleLivePreview(session: WorkspaceSession) {
  clearTimeout(liveTimers.get(session.id));
  liveTimers.set(
    session.id,
    setTimeout(() => {
      liveTimers.delete(session.id);
      try {
        livePreview(session);
      } catch {
        // A half-written file or a folder mid-delete: the next change retries.
      }
    }, LIVE_DELAY_MS),
  );
}

/** Refresh the preview from what is on disk now. True when it changed. */
export function livePreview(session: WorkspaceSession): boolean {
  if (sessions.get(session.id) !== session || session.preview.phase === "building") return false;
  if (session.fileCount > LIVE_MAX_FILES) return false;
  const files = workspaceFiles(session.id) ?? {};
  const plan = previewPlan(files);
  let found: { dist: Record<string, string>; distBinary: Record<string, string> } | null = null;
  if (plan.kind === "static") {
    found = {
      dist: under(files, plan.dir),
      distBinary: readBinaryFiles(join(session.root, plan.dir)),
    };
  } else if (plan.kind === "build") {
    found = builtOutput(join(session.root, plan.dir), plan.outDir);
  }
  if (
    !found ||
    !Object.keys(found.dist).some((p) => p === "index.html" || p.endsWith("/index.html"))
  ) {
    return false;
  }
  const dist = JSON.stringify(found.dist);
  const assets = JSON.stringify(found.distBinary);
  const signature = createHash("sha1").update(dist).update(assets).digest("hex");
  if (liveShown.get(session.id) === signature) return false;
  if (liveShown.size > 500) liveShown.clear();
  liveShown.set(session.id, signature);
  writeAtomic(previewFile(session), dist);
  writeAtomic(previewAssetsFile(session), assets);
  session.preview = {
    phase: "ready",
    revision: session.preview.revision,
    message: null,
    live: Date.now(),
  };
  session.updatedAt = Date.now();
  persist(session);
  return true;
}

/** A static site a build already wrote, in the expected folder or the usual others. */
function builtOutput(
  dir: string,
  outDir: string,
): { dist: Record<string, string>; distBinary: Record<string, string> } | null {
  for (const candidate of [outDir, ...BUILD_OUTPUTS.filter((d) => d !== outDir)]) {
    const out = join(dir, candidate);
    try {
      const dist = readWorkspace(out);
      if (Object.keys(dist).some((p) => p === "index.html" || p.endsWith("/index.html"))) {
        return { dist, distBinary: readBinaryFiles(out) };
      }
    } catch {
      // Not there; try the next.
    }
  }
  return null;
}

/** Install and build a project where it sits, on an isolated host. */
export async function buildInPlace(
  dir: string,
  outDir: string,
): Promise<{
  ok: boolean;
  dist: Record<string, string> | null;
  distBinary?: Record<string, string> | null;
  message: string;
}> {
  const step = async (name: string, command: string) => {
    // The project's own scripts run here, so they get the same short list of
    // variables as the agent's commands, never the server's (its runner token).
    const result = await runShell(command, { cwd: dir, timeoutMs: 600_000, env: allowedEnv() });
    if (result.code === 0) return null;
    const log = `${result.stdout}\n${result.stderr}`.trim().slice(-1500);
    return `The ${name} step failed.${log ? `\n${log}` : ""}`;
  };
  const failed =
    (await step("install", "npm install --no-audit --no-fund --loglevel=error")) ??
    (await step("build", "npm run build"));
  if (failed) return { ok: false, dist: null, message: failed };
  // Where the static site landed: the folder the plan expected, then the
  // usual others (Next.js writes a static export to out/, Create React App
  // to build/, Nuxt and Nitro to .output/public).
  const places = [outDir, ...BUILD_OUTPUTS.filter((d) => d !== outDir)];
  const built = builtOutput(dir, outDir);
  if (built) return { ok: true, ...built, message: "" };
  return {
    ok: false,
    dist: null,
    message:
      `The build finished but no static site was found (looked in ${places.map((d) => `${d}/`).join(", ")}). ` +
      'For a Next.js app set output: "export" in next.config so it writes out/; for anything else make `npm run build` write static files to dist/.',
  };
}

const BUILD_OUTPUTS = ["dist", "out", "build", ".output/public"];

/** Builds through this runner's own /jobs endpoint, so previews share the build
 *  queue, its limits and its container isolation. */
export async function buildViaSelf(
  files: Record<string, string>,
  outDir: string,
  binaryFiles: Record<string, string> = {},
): Promise<{
  ok: boolean;
  dist: Record<string, string> | null;
  /** Built images and fonts, as base64. */
  distBinary?: Record<string, string> | null;
  message: string;
}> {
  const port = process.env.PORT ?? "8792";
  try {
    const res = await fetch(`http://127.0.0.1:${port}/jobs`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${process.env.RUNNER_TOKEN ?? ""}`,
        "x-devstation-caller": "workspace-preview",
      },
      body: JSON.stringify({
        files,
        ...(Object.keys(binaryFiles).length > 0 ? { binaryFiles } : {}),
        phases: ["install", "build"],
        outDir,
      }),
    });
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean;
      dist?: Record<string, string> | null;
      distBinary?: Record<string, string> | null;
      message?: string;
      phases?: Array<{ phase: string; ok: boolean; log?: string }>;
    } | null;
    if (body?.ok && body.dist) {
      return { ok: true, dist: body.dist, distBinary: body.distBinary ?? null, message: "" };
    }
    const failed = body?.phases?.find((p) => !p.ok);
    const log = failed?.log ? `\n${failed.log.slice(-1500)}` : "";
    return {
      ok: false,
      dist: null,
      message: failed
        ? `The ${failed.phase} step failed.${log}`
        : body?.message || `The preview build failed (${res.status}).`,
    };
  } catch (error) {
    return {
      ok: false,
      dist: null,
      message: error instanceof Error ? error.message : "The preview build failed.",
    };
  }
}
