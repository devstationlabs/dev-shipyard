import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { createRepo, findRepo, pushApp, pushFiles } from "./github";

// A fake api.github.com with the one rule that broke "Create repo and push":
// the Git Data API refuses every write on a repository with no commits
// (409 "Git Repository is empty"), and only the Contents API can make the
// first commit.

interface FakeRepo {
  branch: string;
  head: string | null;
  commits: Record<string, { tree: string; parents: string[]; message: string }>;
  trees: Record<string, Array<{ path: string; sha: string }>>;
  blobs: Record<string, string>;
}

let repos: Record<string, FakeRepo>;
let calls: string[];
let seq: number;
const realFetch = globalThis.fetch;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function fakeGithub(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url);
  const method = (init?.method ?? "GET").toUpperCase();
  const path = url.pathname;
  calls.push(`${method} ${path}`);
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  const id = () => `sha${++seq}`;

  if (path === "/user") return Promise.resolve(json(200, { login: "alice", avatar_url: "" }));
  if (path === "/user/repos" && method === "POST") {
    repos[body.name] = { branch: "main", head: null, commits: {}, trees: {}, blobs: {} };
    return Promise.resolve(
      json(201, { default_branch: "main", html_url: `https://github.com/alice/${body.name}` }),
    );
  }
  const m = path.match(/^\/repos\/alice\/([^/]+)(\/.*)?$/);
  if (!m) return Promise.resolve(json(404, { message: "Not Found" }));
  const repo = repos[m[1]];
  const rest = m[2] ?? "";
  if (!repo) return Promise.resolve(json(404, { message: "Not Found" }));
  if (rest === "") {
    return Promise.resolve(
      json(200, { default_branch: repo.branch, html_url: `https://github.com/alice/${m[1]}` }),
    );
  }
  const empty = repo.head === null;
  if (rest.startsWith("/git/") && method !== "GET" && empty) {
    return Promise.resolve(json(409, { message: "Git Repository is empty." }));
  }
  if (rest === `/git/ref/heads/${repo.branch}`) {
    return Promise.resolve(
      empty
        ? json(409, { message: "Git Repository is empty." })
        : json(200, { object: { sha: repo.head } }),
    );
  }
  if (rest.startsWith("/contents/") && method === "PUT") {
    if (!empty) return Promise.resolve(json(422, { message: "sha wasn't supplied" }));
    const blob = id();
    repo.blobs[blob] = Buffer.from(body.content, "base64").toString();
    const tree = id();
    repo.trees[tree] = [{ path: rest.slice("/contents/".length), sha: blob }];
    const commit = id();
    repo.commits[commit] = { tree, parents: [], message: body.message };
    repo.head = commit;
    return Promise.resolve(json(201, { commit: { sha: commit } }));
  }
  if (rest === "/git/blobs") {
    const sha = id();
    repo.blobs[sha] = body.content;
    return Promise.resolve(json(201, { sha }));
  }
  if (rest === "/git/trees") {
    const sha = id();
    repo.trees[sha] = body.tree;
    return Promise.resolve(json(201, { sha }));
  }
  if (rest === "/git/commits") {
    const sha = id();
    repo.commits[sha] = { tree: body.tree, parents: body.parents, message: body.message };
    return Promise.resolve(json(201, { sha }));
  }
  if (rest === `/git/refs/heads/${repo.branch}` && method === "PATCH") {
    const c = repo.commits[body.sha];
    if (!c || (repo.head && !c.parents.includes(repo.head))) {
      return Promise.resolve(json(422, { message: "Update is not a fast forward" }));
    }
    repo.head = body.sha;
    return Promise.resolve(json(200, { object: { sha: body.sha } }));
  }
  return Promise.resolve(json(404, { message: `unhandled ${method} ${path}` }));
}

/** The files at the head of a fake repo's branch. */
function headFiles(name: string): Record<string, string> {
  const repo = repos[name];
  const tree = repo.trees[repo.commits[repo.head as string].tree];
  return Object.fromEntries(tree.map((e) => [e.path, repo.blobs[e.sha]]));
}

beforeEach(() => {
  repos = {};
  calls = [];
  seq = 0;
  globalThis.fetch = fakeGithub as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const files = { "app/index.html": "<h1>hi</h1>", "app/src/main.js": "console.log(1)" };

describe("GitHub: create the repo, then push to it", () => {
  it("step 1 creates an empty repository and pushes nothing", async () => {
    const repo = await createRepo({ token: "t", repoName: "tip-jar", isPrivate: true });
    expect(repo).toMatchObject({ owner: "alice", name: "tip-jar", defaultBranch: "main" });
    expect(repos["tip-jar"].head).toBeNull();
    expect(calls.some((c) => c.includes("/git/"))).toBe(false);
  });

  it("step 2 pushes the app into the empty repository it just made", async () => {
    const repo = await createRepo({ token: "t", repoName: "tip-jar", isPrivate: true });
    const out = await pushFiles({ token: "t", repo, files, message: "First push" });
    expect(out).toMatchObject({ owner: "alice", name: "tip-jar" });
    // The app is at the repo root, not under app/.
    expect(headFiles("tip-jar")).toEqual({
      "index.html": "<h1>hi</h1>",
      "src/main.js": "console.log(1)",
    });
    const head = repos["tip-jar"].commits[repos["tip-jar"].head as string];
    expect(head.message).toBe("First push");
    expect(head.parents).toHaveLength(1);
  });

  it("a later push is one more commit on top", async () => {
    const repo = await createRepo({ token: "t", repoName: "tip-jar", isPrivate: true });
    await pushFiles({ token: "t", repo, files });
    const first = repos["tip-jar"].head;
    await pushFiles({ token: "t", repo, files: { "app/index.html": "<h1>v2</h1>" } });
    expect(repos["tip-jar"].commits[repos["tip-jar"].head as string].parents).toEqual([
      first as string,
    ]);
    expect(headFiles("tip-jar")).toEqual({ "index.html": "<h1>v2</h1>" });
  });

  it("creating again reuses the repository instead of failing", async () => {
    await createRepo({ token: "t", repoName: "tip-jar", isPrivate: true });
    await createRepo({ token: "t", repoName: "tip-jar", isPrivate: true });
    expect(calls.filter((c) => c === "POST /user/repos")).toHaveLength(1);
  });

  it("fixes repos left empty by the old one-step flow", async () => {
    repos["left-empty"] = { branch: "main", head: null, commits: {}, trees: {}, blobs: {} };
    const out = await pushApp({ token: "t", repoName: "left-empty", isPrivate: true, files });
    expect(out.name).toBe("left-empty");
    expect(Object.keys(headFiles("left-empty")).sort()).toEqual(["index.html", "src/main.js"]);
  });

  it("findRepo is null for a repository that does not exist", async () => {
    expect(await findRepo("t", "alice", "nope")).toBeNull();
  });
});
