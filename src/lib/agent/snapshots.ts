import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { listWorkspaceBounded } from "./repo-session";
import { isGitInternal, Workspace } from "./workspace";

// Undo for a workspace that is not a git repository.
//
// Checkpointing through git is the better mechanism and stays the default: a
// checkpoint you can read with `git log` and recover by hand is one a person
// can trust. But it only exists where git does, and the agent is meant to be
// exactly as capable pointed at an empty folder as at a mature project. Until
// now the honest consequence of that was `doctor` reporting "no, so there are
// no checkpoints and no undo": truthful, and still a capability that silently
// depended on someone else's choice of version control.
//
// So this is the second path. Same shape as the git one, deliberately: take a
// checkpoint after a turn that changed something, list them, and rewind the
// most recent. It copies files rather than diffing them, which is the right
// trade at this size -- a workspace the agent can read is small, and a copy
// nobody has to decode is the thing you want when the clever mechanism is what
// went wrong.

const DIR = ".devstation/checkpoints";
/** Enough to undo a session's worth of work, bounded so a long session does
 *  not quietly fill a disk with copies of a project. */
const KEEP = 20;

export interface Snapshot {
  id: string;
  at: string;
  message: string;
  /** Paths captured, relative to the workspace root. */
  files: string[];
}

function storeDir(root: string): string {
  return join(root, DIR);
}

/** Snapshots, newest first. */
export function listSnapshots(root: string): Snapshot[] {
  const dir = storeDir(root);
  if (!existsSync(dir)) return [];
  const found: Snapshot[] = [];
  for (const entry of readdirSync(dir)) {
    const manifest = join(dir, entry, "manifest.json");
    if (!existsSync(manifest)) continue;
    try {
      found.push(JSON.parse(readFileSync(manifest, "utf8")) as Snapshot);
    } catch {
      // A half-written manifest is not a reason to lose the others.
    }
  }
  return found.sort((a, b) => b.id.localeCompare(a.id));
}

/**
 * The next snapshot id: a zero-padded sequence, then the time.
 *
 * The sequence is what orders them, and it has to be, because the clock is
 * not enough. The first version used `Date.now()` with a random suffix and
 * passed locally for exactly the wrong reason -- this machine was slow enough
 * that consecutive turns landed in different milliseconds. CI was not: two
 * snapshots in the same millisecond sorted by their random suffixes, so "undo"
 * rewound to whichever one happened to sort highest rather than to the most
 * recent, and the test that goes back two turns failed there and nowhere else.
 *
 * Counted from what is on disk rather than from a variable in memory, so it
 * survives a restart and a second process.
 */
function nextId(root: string): string {
  const highest = listSnapshots(root).reduce((max, snap) => {
    const seq = Number.parseInt(snap.id.split("-")[0], 10);
    return Number.isFinite(seq) && seq > max ? seq : max;
  }, 0);
  // The timestamp stays, for a human reading the directory.
  return `${String(highest + 1).padStart(6, "0")}-${Date.now()}`;
}

/**
 * Copy the current state of the workspace aside.
 *
 * Uses the workspace's own reader, so it captures exactly what the agent can
 * see and skips what it skips: node_modules, dist, .git and the rest. Without
 * that, a checkpoint of a project with dependencies installed would copy tens
 * of thousands of files nobody wants back.
 */
export interface SnapshotOptions {
  /** Defaults to HOME. A home directory is never copied. */
  home?: string;
  maxFiles?: number;
  maxBytes?: number;
  /** Told why no snapshot was taken, when it was refused rather than empty. */
  onSkip?: (reason: string) => void;
}

/** Beyond these a copy-aside checkpoint is the wrong mechanism, not a slow one:
 *  a tree that size belongs in git, and copying it on every turn fills a disk. */
const SNAPSHOT_MAX_FILES = 5_000;
const SNAPSHOT_MAX_BYTES = 50 * 1024 * 1024;

export function takeSnapshot(
  root: string,
  message: string,
  opts: SnapshotOptions = {},
): Snapshot | null {
  const home = opts.home ?? process.env.HOME ?? "";
  const strip = (p: string) => p.replace(/\/+$/, "");
  if (home && strip(root) === strip(home)) {
    opts.onSkip?.("a home directory is never copied aside. cd into a project to get undo.");
    return null;
  }

  const listed = listWorkspaceBounded(root, {
    maxFiles: opts.maxFiles ?? SNAPSHOT_MAX_FILES,
    maxBytes: opts.maxBytes ?? SNAPSHOT_MAX_BYTES,
  });
  if (listed.stopped) {
    const limit =
      listed.stopped === "max-bytes"
        ? `${Math.round((opts.maxBytes ?? SNAPSHOT_MAX_BYTES) / 1024 / 1024)}MB`
        : listed.stopped === "max-files"
          ? `${(opts.maxFiles ?? SNAPSHOT_MAX_FILES).toLocaleString("en-US")} files`
          : "the time limit";
    opts.onSkip?.(
      `this workspace is larger than ${limit}, too large to copy aside each turn. Put it under git for undo.`,
    );
    return null;
  }

  const files = listed.paths.filter(
    (p) => !p.startsWith(`${DIR}/`) && !p.startsWith(".devstation/"),
  );
  if (files.length === 0) return null;

  const id = nextId(root);
  const dir = join(storeDir(root), id);
  mkdirSync(join(dir, "files"), { recursive: true });

  const captured: string[] = [];
  for (const path of files) {
    const from = join(root, path);
    if (!existsSync(from)) continue;
    const to = join(dir, "files", path);
    mkdirSync(dirname(to), { recursive: true });
    try {
      cpSync(from, to);
      captured.push(path);
    } catch {
      // An unreadable file is not a reason to abandon the checkpoint; it is
      // recorded as absent, which is what restoring it will then do.
    }
  }

  const snapshot: Snapshot = {
    id,
    at: new Date().toISOString(),
    message,
    files: captured,
  };
  writeFileSync(join(dir, "manifest.json"), `${JSON.stringify(snapshot, null, 2)}\n`);
  prune(root);
  return snapshot;
}

/** Keep the newest KEEP, so a long session does not fill a disk. */
function prune(root: string) {
  const all = listSnapshots(root);
  for (const old of all.slice(KEEP)) {
    rmSync(join(storeDir(root), old.id), { recursive: true, force: true });
  }
}

/**
 * Put the workspace back to the most recent snapshot.
 *
 * Restores every captured file and deletes anything created since, which is
 * what makes this an undo rather than a merge: a turn that added three files
 * and changed one is not undone by restoring the one.
 *
 * The snapshot is consumed. Undo twice goes back two turns, matching what
 * `git reset --hard HEAD~1` does on the other path.
 */
export function undoSnapshot(root: string): { ok: boolean; message: string } {
  const [latest] = listSnapshots(root);
  if (!latest) {
    return { ok: false, message: "There is no checkpoint to undo." };
  }

  const dir = join(storeDir(root), latest.id);
  // The manifest lives inside the workspace, where a sandboxed command can
  // rewrite it. Every path in it is resolved through the workspace's own
  // bounds check (symlinks followed) before anything is written: a manifest
  // listing "../../.bashrc" used to make undo write outside the project.
  const workspace = new Workspace(root);
  const targets: Array<{ from: string; to: string }> = [];
  for (const path of latest.files) {
    const resolved = workspace.resolve(path);
    if (
      !resolved.ok ||
      isGitInternal(path) ||
      path.startsWith(".devstation/") ||
      /[\\/]\.\.(?:[\\/]|$)|^\.\.(?:[\\/]|$)/.test(path)
    ) {
      return {
        ok: false,
        message: `That checkpoint lists a file outside the project (${path.slice(0, 80)}), so nothing was restored.`,
      };
    }
    targets.push({ from: join(dir, "files", path), to: resolved.absolute });
  }
  const kept = new Set(latest.files);

  // Anything the agent can see that was not in the snapshot arrived after it.
  // The same bounded walk the snapshot used, so the two agree on what "the
  // workspace" is and undo never deletes something the snapshot chose to skip.
  for (const path of listWorkspaceBounded(root).paths) {
    if (kept.has(path) || path.startsWith(".devstation/")) continue;
    rmSync(join(root, path), { force: true });
  }

  for (const { from, to } of targets) {
    if (!existsSync(from)) continue;
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to);
  }

  rmSync(dir, { recursive: true, force: true });
  return { ok: true, message: `Undid ${latest.message}` };
}

/** Throw away one snapshot, for a turn that turned out to change nothing. */
export function discardSnapshot(root: string, id: string): void {
  rmSync(join(storeDir(root), id), { recursive: true, force: true });
}

/** True when this workspace has snapshot checkpoints to offer. */
export function hasSnapshots(root: string): boolean {
  return listSnapshots(root).length > 0;
}
