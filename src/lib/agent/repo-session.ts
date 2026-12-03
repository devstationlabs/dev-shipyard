import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { looksBinary, Workspace } from "./workspace";
import { protectControlFiles, runGit } from "./git";
import type { RunResult } from "./orchestrator";
import { PUBLIC_DOMAIN } from "@/lib/site-hosts";

// Running the agent against a repository somebody already has.
//
// The repository arrives as a file map, is written into a workspace, worked on
// like any other workspace, and leaves as a file map again. No git remote is
// configured and no credential is written anywhere in it, which is what keeps
// the pull request the person's action: the agent produces edited files and
// nothing else, and the signed-in session turns those into a branch.
//
// The workspace still gets its own local `git init` and first commit. That is
// not for pushing; it is so checkpoints and undo work exactly as they do on a
// local repository, and so the agent can run `git diff` to see its own work.

/** Directories never read back out of a workspace.
 *
 *  `.agent` and `.devstation` are the important ones and were found by a test:
 *  without them the agent's own session transcript and event log are read back
 *  as "changed files" and committed into the pull request, publishing whatever
 *  the run happened to have in context into somebody's repository. The rest are
 *  build output and dependencies, kept in step with what the archive reader
 *  drops on the way in. */
const SKIP_DIRS = new Set([
  ".git",
  ".agent",
  ".devstation",
  "node_modules",
  ".next",
  "dist",
  "build",
  ".turbo",
]);

export interface Materialised {
  written: number;
  /** Paths the workspace refused, with its reason. Reported rather than
   *  swallowed: a file missing from the workspace changes what the agent can
   *  conclude about the repository. */
  refused: Array<{ path: string; why: string }>;
}

export function materialise(files: Record<string, string>, root: string): Materialised {
  const workspace = new Workspace(root);
  const refused: Array<{ path: string; why: string }> = [];
  let written = 0;

  for (const [path, content] of Object.entries(files)) {
    const result = workspace.write(path, content);
    if (result.ok) written++;
    else refused.push({ path, why: result.reason });
  }
  return { written, refused };
}

/**
 * The files that actually went in, to compare against what comes out.
 *
 * A path the workspace refused (a `.mcp.json`, a credentials file) was never
 * on disk, so it is missing from the read-back, and comparing against the
 * original map would propose deleting it from somebody's repository.
 */
export function acceptedFiles(
  files: Record<string, string>,
  materialised: Materialised,
): Record<string, string> {
  const refused = new Set(materialised.refused.map((r) => r.path));
  const out: Record<string, string> = {};
  for (const [path, content] of Object.entries(files)) if (!refused.has(path)) out[path] = content;
  return out;
}

/**
 * A local repository, so checkpoints and undo behave normally.
 *
 * The identity is supplied per-invocation and no remote is added. A workspace
 * that cannot push is a workspace that cannot push by accident.
 */
export async function initLocalRepo(root: string, ref: string): Promise<boolean> {
  // Three hardened invocations rather than one `&&` string, so the second and
  // third pick up the overrides computed from the config the first one wrote.
  const init = await runGit(root, "init -q", 60_000);
  if (!init.ok) return false;
  await protectControlFiles(root);
  const add = await runGit(root, "add -A", 120_000);
  if (!add.ok) return false;
  const result = await runGit(
    root,
    // `ref` comes from a request body or a branch name somebody chose: single-
    // quoted and reduced to the characters a git ref can contain, so $(...)
    // and backticks in it never reach the shell.
    `-c user.name='DevStation agent' -c user.email='agent@${PUBLIC_DOMAIN}' ` +
      `commit -q --no-verify -m ${singleQuote(`base: ${safeRefLabel(ref)}`)} --allow-empty`,
    120_000,
  );
  return result.ok;
}

function singleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** A ref as it may appear in a commit message: git's own ref characters only. */
export function safeRefLabel(ref: string): string {
  return (
    String(ref ?? "")
      .replace(/[^A-Za-z0-9._/@+-]/g, "_")
      .slice(0, 200) || "HEAD"
  );
}

export { isValidRefName } from "./git-ops";

/** Every text file in the workspace, as a map, ready to compare against what
 *  went in. Read from disk rather than from what the agent said it wrote: a
 *  tool that reported success and did nothing would otherwise produce an empty
 *  pull request with a confident description. */
export function readWorkspace(root: string, maxFileBytes = 1024 * 1024): Record<string, string> {
  const files: Record<string, string> = {};

  const walk = (dir: string) => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      if (item.isSymbolicLink()) continue; // never follow a link out of the tree
      const full = join(dir, item.name);
      if (item.isDirectory()) {
        if (SKIP_DIRS.has(item.name)) continue;
        walk(full);
        continue;
      }
      if (!item.isFile()) continue;
      if (statSync(full).size > maxFileBytes) continue;
      const buffer = readFileSync(full);
      if (looksBinary(buffer)) continue;
      files[relative(root, full).split(sep).join("/")] = buffer.toString("utf8");
    }
  };

  walk(root);
  return files;
}

/** Why a bounded read stopped short of the whole tree, or null if it did not. */
export type ReadStop = null | "max-files" | "deadline";

export interface BoundedRead {
  files: Record<string, string>;
  stopped: ReadStop;
}

/** Build output and caches, beyond what readWorkspace already skips. None of it
 *  is source anybody wants searched. */
const INDEX_SKIP_DIRS = new Set([
  ...SKIP_DIRS,
  "target",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  ".gradle",
  "out",
]);

/** Hidden directories that are part of a project rather than a tool's cache. */
const HIDDEN_KEEP = new Set([".github"]);

/**
 * The index's walk: bounded, and blind to hidden directories except .github.
 *
 * readWorkspace reads everything, which is right for building a pull request
 * and why it is left exactly as it was: a PR that could not see .husky or
 * .changeset would report them deleted. The index has a different job, and
 * the unbounded walk is what made `devstation` in /root sit silent for minutes.
 * There were about 495,000 files under it once build folders were skipped,
 * roughly 480,000 of them in hidden tool caches -- ~/.bun, ~/.npm, ~/.cache,
 * ~/.cargo -- all read into memory on the main thread before the first turn.
 *
 * Stops at a file count and a deadline and says which, so a huge tree costs a
 * bounded wait and a sentence instead of an apparent hang.
 */
export function readWorkspaceBounded(
  root: string,
  opts: { maxFiles?: number; deadlineMs?: number; maxFileBytes?: number } = {},
): BoundedRead {
  const maxFiles = opts.maxFiles ?? 20_000;
  const until = Date.now() + (opts.deadlineMs ?? 10_000);
  const maxBytes = opts.maxFileBytes ?? 1024 * 1024;
  const files: Record<string, string> = {};
  let seen = 0;
  let stopped: ReadStop = null;

  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // unreadable directory: skip it, do not fail the index
    }
    for (const item of entries) {
      if (stopped) return;
      if (item.isSymbolicLink()) continue;
      const full = join(dir, item.name);
      if (item.isDirectory()) {
        if (INDEX_SKIP_DIRS.has(item.name)) continue;
        if (item.name.startsWith(".") && !HIDDEN_KEEP.has(item.name)) continue;
        walk(full);
        continue;
      }
      if (!item.isFile()) continue;
      if (seen >= maxFiles) {
        stopped = "max-files";
        return;
      }
      // Checked every 64 files rather than every one: Date.now() is cheap, but
      // not free across hundreds of thousands of entries.
      if ((seen & 63) === 0 && Date.now() > until) {
        stopped = "deadline";
        return;
      }
      seen++;
      try {
        if (statSync(full).size > maxBytes) continue;
        const buffer = readFileSync(full);
        if (looksBinary(buffer)) continue;
        files[relative(root, full).split(sep).join("/")] = buffer.toString("utf8");
      } catch {
        // A file that vanished or cannot be read mid-walk is not an error.
      }
    }
  };

  walk(root);
  return { files, stopped };
}

/** What Workspace.list has always skipped, for walks that must match it. */
const SNAPSHOT_SKIP_DIRS = new Set([...SKIP_DIRS, ".output", ".venv"]);

export interface BoundedList {
  paths: string[];
  bytes: number;
  stopped: null | "max-files" | "max-bytes" | "deadline";
}

/**
 * Paths and total size, bounded, without reading any content.
 *
 * For undo snapshots, which copy what they list. Their walk was unbounded, and
 * once /root stopped being mistaken for a git repository, the first turn there
 * copied the home directory aside -- 3.9GB across two runs, before a single
 * tool ran. `skipHidden` is false for snapshots, so a project's .vscode or
 * .husky still gets a way back; the index sets it true to miss tool caches.
 */
export function listWorkspaceBounded(
  root: string,
  opts: { maxFiles?: number; maxBytes?: number; deadlineMs?: number; skipHidden?: boolean } = {},
): BoundedList {
  const maxFiles = opts.maxFiles ?? Number.POSITIVE_INFINITY;
  const maxBytes = opts.maxBytes ?? Number.POSITIVE_INFINITY;
  const until = Date.now() + (opts.deadlineMs ?? 10_000);
  const paths: string[] = [];
  let bytes = 0;
  let stopped: BoundedList["stopped"] = null;

  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of entries) {
      if (stopped) return;
      if (item.isSymbolicLink()) continue;
      const full = join(dir, item.name);
      if (item.isDirectory()) {
        if (SNAPSHOT_SKIP_DIRS.has(item.name)) continue;
        if (opts.skipHidden && item.name.startsWith(".") && !HIDDEN_KEEP.has(item.name)) continue;
        walk(full);
        continue;
      }
      if (!item.isFile()) continue;
      if (paths.length >= maxFiles) {
        stopped = "max-files";
        return;
      }
      if ((paths.length & 63) === 0 && Date.now() > until) {
        stopped = "deadline";
        return;
      }
      try {
        bytes += statSync(full).size;
      } catch {
        continue;
      }
      if (bytes > maxBytes) {
        stopped = "max-bytes";
        return;
      }
      paths.push(relative(root, full).split(sep).join("/"));
    }
  };

  walk(root);
  return { paths: paths.sort(), bytes, stopped };
}

export interface Proposal {
  title: string;
  body: string;
  message: string;
}

const MAX_TITLE = 72;

/** What the pull request says.
 *
 *  Written from the run, not by asking the model a second time: a separate
 *  "now summarise what you did" turn costs money and is free to describe work
 *  that did not happen. The files listed here are the ones actually about to
 *  be committed.
 */
export function proposalFor(goal: string, result: RunResult, files: string[]): Proposal {
  // The goal, not the closing message. They are different kinds of sentence:
  // the goal describes the change that was wanted, the closing message reports
  // whether it worked. Taking the first line of the latter produced live pull
  // requests titled "Both tests pass now." and "Done. Summary:". This is only
  // the fallback; the agent is asked for a real title and it is preferred.
  const firstLine = (goal || result.summary).split("\n")[0].trim();
  const title =
    firstLine.length > MAX_TITLE ? `${firstLine.slice(0, MAX_TITLE - 3)}...` : firstLine;

  const fileList =
    files.length === 0
      ? "_No files changed._"
      : files
          .slice(0, 50)
          .map((f) => `- \`${f}\``)
          .join("\n") + (files.length > 50 ? `\n- ...and ${files.length - 50} more` : "");

  const body = [
    `**Asked for:** ${goal}`,
    "",
    result.summary || "No summary was produced.",
    "",
    "### Files changed",
    fileList,
    "",
    "---",
    `Opened by the DevStation coding agent after ${result.steps} step(s), ` +
      `about $${result.costUsd.toFixed(2)}. Review it as you would any other change: ` +
      "nothing here has been merged, and the agent could not open this itself.",
  ].join("\n");

  return { title, body, message: `${title}\n\n${goal}` };
}
