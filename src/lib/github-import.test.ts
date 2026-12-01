import { describe, expect, test } from "bun:test";
import { importFromGithub, parseGithubUrl, pickSources } from "./github-import";

describe("parseGithubUrl", () => {
  test("repositories, folders, files and raw URLs", () => {
    expect(parseGithubUrl("OpenZeppelin/openzeppelin-contracts")).toEqual({
      owner: "OpenZeppelin",
      repo: "openzeppelin-contracts",
      path: "",
      kind: "dir",
    });
    expect(parseGithubUrl("https://github.com/a/b.git")).toMatchObject({
      owner: "a",
      repo: "b",
      kind: "dir",
    });
    expect(parseGithubUrl("https://github.com/a/b/tree/main/src/tokens")).toEqual({
      owner: "a",
      repo: "b",
      ref: "main",
      path: "src/tokens",
      kind: "dir",
    });
    expect(parseGithubUrl("https://github.com/a/b/blob/v1.0/src/T.sol")).toEqual({
      owner: "a",
      repo: "b",
      ref: "v1.0",
      path: "src/T.sol",
      kind: "file",
    });
    expect(parseGithubUrl("https://raw.githubusercontent.com/a/b/main/src/T.sol")).toEqual({
      owner: "a",
      repo: "b",
      ref: "main",
      path: "src/T.sol",
      kind: "file",
    });
  });
  test("anything else is refused", () => {
    for (const bad of [
      "https://gitlab.com/a/b",
      "https://github.com/a",
      "not a url at all",
      "https://github.com/a/b/issues/3",
      "https://github.com/a/b%2F/x",
    ]) {
      expect(parseGithubUrl(bad)).toBeNull();
    }
  });
});

describe("pickSources", () => {
  test("Solidity sources only, without tests, scripts and libraries", () => {
    const tree = [
      "src/T.sol",
      "src/I.sol",
      "test/T.t.sol",
      "script/D.s.sol",
      "lib/forge-std/src/Test.sol",
      "src/mocks/M.sol",
      "README.md",
      "src/x.t.sol",
    ];
    expect(pickSources(tree, "")).toEqual(["src/I.sol", "src/T.sol", "src/mocks/M.sol"]);
    expect(pickSources(tree, "src/mocks")).toEqual(["src/mocks/M.sol"]);
  });
});

describe("importFromGithub", () => {
  const fake = (routes: Record<string, unknown>) =>
    (async (url: string) => {
      const hit = routes[String(url)];
      if (hit === undefined) return new Response("nope", { status: 404 });
      return typeof hit === "string" ? new Response(hit) : Response.json(hit);
    }) as unknown as typeof fetch;

  test("a folder on the default branch, paths relative to it", async () => {
    const f = fake({
      "https://api.github.com/repos/a/b": { default_branch: "main" },
      "https://api.github.com/repos/a/b/git/trees/main?recursive=1": {
        tree: [
          { path: "src/T.sol", type: "blob", size: 10 },
          { path: "src/sub/U.sol", type: "blob", size: 10 },
          { path: "test/T.t.sol", type: "blob", size: 10 },
        ],
      },
      "https://raw.githubusercontent.com/a/b/main/src/T.sol": "contract T {}",
      "https://raw.githubusercontent.com/a/b/main/src/sub/U.sol": "contract U {}",
    });
    const r = await importFromGithub("https://github.com/a/b/tree/main/src", f);
    expect(r.entries.map((e) => e.path)).toEqual(["T.sol", "sub/U.sol"]);
    expect(r.label).toBe("a/b/src");
  });

  test("a single file, and a clear error for a missing repository", async () => {
    const f = fake({ "https://raw.githubusercontent.com/a/b/main/src/T.sol": "contract T {}" });
    const r = await importFromGithub("https://github.com/a/b/blob/main/src/T.sol", f);
    expect(r.entries).toEqual([{ path: "T.sol", content: "contract T {}" }]);
    await expect(importFromGithub("a/missing", f)).rejects.toThrow(/Not found/);
  });
});
