import { describe, expect, test } from "bun:test";
import { execSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalRepo } from "./repo-session";
import { gitArgProblem, isValidRefName } from "./git-ops";
import { agentDiff, checkpoint, git, repoConfigProblem } from "./git";
import { Workspace } from "./workspace";
import { createCommand } from "./sandbox-exec";

// Each test here reproduces an exploit found in the audit and asserts that it
// no longer works. They are written as attacks, not as unit checks, so a
// regression shows up as "the attack succeeded".

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "ds-harden-"));
}

function gitRepo(): string {
  const root = scratch();
  execSync("git init -q && git -c user.name=t -c user.email=t@t commit -q --allow-empty -m init", {
    cwd: root,
  });
  return root;
}

describe("ref injection into the host shell", () => {
  test("a ref carrying $(...) does not execute", async () => {
    const root = scratch();
    const marker = join(root, "PWNED");
    const ok = await initLocalRepo(root, `$(touch ${marker})`);
    expect(ok).toBe(true);
    expect(existsSync(marker)).toBe(false);
  });

  test("a ref carrying backticks does not execute", async () => {
    const root = scratch();
    const marker = join(root, "PWNED2");
    await initLocalRepo(root, `\`touch ${marker}\``);
    expect(existsSync(marker)).toBe(false);
  });

  test("request boundaries refuse refs that are not ref-shaped", () => {
    expect(isValidRefName("main")).toBe(true);
    expect(isValidRefName("feature/x-1.2")).toBe(true);
    expect(isValidRefName("$(curl x|sh)")).toBe(false);
    expect(isValidRefName("`id`")).toBe(false);
    expect(isValidRefName("-upload-pack=x")).toBe(false);
    expect(isValidRefName("a..b")).toBe(false);
    expect(isValidRefName("a b")).toBe(false);
  });
});

describe(".git cannot be written through the file tools", () => {
  test("direct writes into .git are refused", () => {
    const ws = new Workspace(gitRepo());
    expect(ws.write(".git/config", "[core]\n fsmonitor = touch x").ok).toBe(false);
    expect(ws.write(".git/hooks/pre-commit", "#!/bin/sh\ntouch x").ok).toBe(false);
    expect(ws.write("sub/.GIT/config", "x").ok).toBe(false);
    expect(ws.write("src/app.ts", "ok").ok).toBe(true);
  });

  test("a symlink pointing at .git is refused", () => {
    const root = gitRepo();
    symlinkSync(join(root, ".git"), join(root, "innocent"));
    const ws = new Workspace(root);
    expect(ws.write("innocent/config", "[core]\n fsmonitor = touch x").ok).toBe(false);
  });
});

describe("host git cannot be steered into running programs", () => {
  test("a planted core.fsmonitor does not run on checkpoint", async () => {
    const root = gitRepo();
    const marker = join(root, "..", `fsmon-${Date.now()}`);
    // Planted the way a sandboxed shell could have planted it.
    execSync(`git config core.fsmonitor "touch ${marker}; false"`, { cwd: root });
    writeFileSync(join(root, "a.txt"), "changed");
    const result = await checkpoint(root, "test");
    expect(result.ok).toBe(false);
    expect(result.message).toContain("core.fsmonitor");
    expect(existsSync(marker)).toBe(false);
  });

  test("a planted filter driver does not run on checkpoint", async () => {
    const root = gitRepo();
    const marker = join(root, "..", `filter-${Date.now()}`);
    execSync(`git config filter.evil.clean "touch ${marker}; cat"`, { cwd: root });
    writeFileSync(join(root, ".gitattributes"), "* filter=evil\n");
    writeFileSync(join(root, "a.txt"), "changed");
    await checkpoint(root, "test");
    expect(existsSync(marker)).toBe(false);
  });

  test("git lfs's standard driver is not mistaken for an attack", async () => {
    const root = gitRepo();
    execSync('git config filter.lfs.clean "git-lfs clean -- %f"', { cwd: root });
    expect(await repoConfigProblem(root)).toBeNull();
  });

  test("read-only git ops refuse options that write files or run drivers", async () => {
    const root = gitRepo();
    const target = join(root, "..", `written-${Date.now()}`);
    const result = await git(root, "log", [`--output=${target}`]);
    expect(result.ok).toBe(false);
    expect(existsSync(target)).toBe(false);
    expect(gitArgProblem("diff", ["--ext-diff"])).not.toBeNull();
    expect(gitArgProblem("diff", ["--textconv"])).not.toBeNull();
    expect(gitArgProblem("log", ["-c", "core.pager=sh"])).not.toBeNull();
    expect(gitArgProblem("log", ["--oneline", "-5"])).toBeNull();
    expect(gitArgProblem("diff", ["--", "--output=not-an-option"])).toBeNull();
    expect((await agentDiff(root, ["--output=/tmp/x"])).ok).toBe(false);
  });

  test("ordinary checkpoints still work", async () => {
    const root = gitRepo();
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n");
    const result = await checkpoint(root, "add a");
    expect(result.ok).toBe(true);
    expect(result.sha).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe("the sandbox cannot write .git", () => {
  test("a workspace's .git is mounted read-only", () => {
    const command = createCommand({
      name: "n",
      session: "s",
      workspace: "/w",
      image: "i",
      runtime: "runsc",
      network: false,
      lifetimeSeconds: 60,
      memory: "1g",
      cpus: "1",
      pidsLimit: 64,
      user: "1000:1000",
      gitDir: "/w/.git",
    });
    expect(command).toContain("'/w/.git:/work/.git:ro'");
  });
});
