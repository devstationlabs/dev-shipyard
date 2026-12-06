// Pushing a generated app to GitHub.
//
// Runs on the SERVER, with an OAuth token from the signed-in session: see
// src/lib/github-oauth.server.ts. Earlier this took a pasted personal access
// token and ran in the browser, which kept the user's own secret off our
// infrastructure. OAuth changes the calculus: the token is issued to this app,
// lives in an httpOnly cookie the page cannot read, and an OAuth token can do
// the two things a fine-grained PAT cannot: create a repository
// (POST /user/repos) and read the signed-in account (GET /user). That is what
// collapses the flow to "connect once, then push".

import { githubFetch, readGithub } from "./github-fetch";

const API = "https://api.github.com";

export interface GithubUser {
  login: string;
  avatarUrl: string;
}

export interface PushTarget {
  owner: string;
  name: string;
  url: string;
  pushedAt: number;
}

// --- API -------------------------------------------------------------------

async function gh<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await githubFetch(`${API}${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      authorization: `Bearer ${token}`,
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    // GitHub's own message is the useful one ("Bad credentials", "name already
    // exists on this account"); a generic "request failed" would send the user
    // hunting for a problem GitHub already named.
    throw new Error(body?.message || `GitHub request failed (${res.status})`);
  }
  return (await readGithub(() => res.json())) as T;
}

/** The signed-in account. An OAuth token can always read this, which is why
 *  the owner no longer has to be typed in. */
export async function whoami(token: string): Promise<GithubUser> {
  const u = await gh<{ login: string; avatar_url: string }>(token, "/user");
  return { login: u.login, avatarUrl: u.avatar_url };
}

/** Turn a project name into something GitHub will accept as a repo name. */
export function repoNameFrom(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 90);
  return slug || "devstation-app";
}

export interface RepoRef {
  owner: string;
  name: string;
  url: string;
  defaultBranch: string;
}

const authHeaders = (token: string) => ({
  authorization: `Bearer ${token}`,
  accept: "application/vnd.github+json",
});

function sessionExpired(e: unknown): never {
  const why = e instanceof Error ? e.message : "";
  if (/Bad credentials|requires authentication/i.test(why)) {
    throw new Error("Your GitHub session has expired. Connect your account again.");
  }
  throw e;
}

/** The repository `owner/name`, or null when there is none the token can see. */
export async function findRepo(
  token: string,
  owner: string,
  name: string,
): Promise<RepoRef | null> {
  const res = await githubFetch(`${API}/repos/${owner}/${name}`, { headers: authHeaders(token) });
  if (!res.ok) return null;
  const r = (await readGithub(() => res.json())) as { default_branch: string; html_url: string };
  return { owner, name, url: r.html_url, defaultBranch: r.default_branch || "main" };
}

/** Step 1: the repository. An existing repo of that name on the signed-in
 *  account is reused, so running this again after a failure is harmless. */
export async function createRepo(params: {
  token: string;
  repoName: string;
  isPrivate: boolean;
}): Promise<RepoRef> {
  const { token, repoName: name } = params;
  const owner = (await whoami(token)).login;
  const existing = await findRepo(token, owner, name);
  if (existing) return existing;
  // An OAuth token with the `repo` scope may create repositories, including
  // private ones: the whole reason sign-in replaced a pasted token here.
  const created = await gh<{ default_branch: string; html_url: string }>(token, "/user/repos", {
    method: "POST",
    body: JSON.stringify({
      name,
      private: params.isPrivate,
      description: "Built with DevStation",
      auto_init: false,
    }),
  }).catch(sessionExpired);
  return { owner, name, url: created.html_url, defaultBranch: created.default_branch || "main" };
}

/** The commit a branch points at, or null while the repository has none
 *  (GitHub answers 404 or 409 "Git Repository is empty"). */
async function branchHead(token: string, base: string, branch: string): Promise<string | null> {
  const ref = await githubFetch(`${API}${base}/git/ref/heads/${branch}`, {
    headers: authHeaders(token),
  });
  if (!ref.ok) return null;
  const r = (await readGithub(() => ref.json())) as { object: { sha: string } };
  return r.object.sha;
}

/** GitHub's Git Data API refuses every write (blobs, trees, commits) on a
 *  repository with no commits: "Git Repository is empty". That is why a repo
 *  could be created and then never pushed to. The Contents API is the one
 *  write that works on an empty repo, so it makes the first commit, and the
 *  push builds on top of it. */
async function firstCommit(token: string, repo: RepoRef): Promise<string> {
  const base = `/repos/${repo.owner}/${repo.name}`;
  try {
    await gh(token, `${base}/contents/README.md`, {
      method: "PUT",
      body: JSON.stringify({
        message: "Create repository",
        content: Buffer.from(`# ${repo.name}\n\nBuilt with DevStation.\n`).toString("base64"),
        branch: repo.defaultBranch,
      }),
    });
  } catch {
    // Something else made the first commit meanwhile (GitHub's own README,
    // another tab): use that one.
  }
  for (let i = 0; i < 5; i++) {
    const head = await branchHead(token, base, repo.defaultBranch);
    if (head) return head;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("GitHub has not finished setting up the repository. Push again in a minute.");
}

/** Step 2: the files, as ONE commit on the default branch.
 *
 *  Uses the Git Data API (blobs -> tree -> commit -> ref) rather than the
 *  Contents API, which would produce a separate commit per file and turn a
 *  twenty-file app into twenty commits of noise. */
export async function pushFiles(params: {
  token: string;
  repo: RepoRef;
  files: Record<string, string>;
  message?: string;
}): Promise<PushTarget> {
  const { token, repo, files } = params;
  const entries = Object.entries(files).map(([path, content]) => [
    // Generated apps live under app/ in the workspace; the repo root should be
    // the app itself, not a folder containing it.
    path.replace(/^app\//, ""),
    content,
  ]) as Array<[string, string]>;
  if (entries.length === 0) throw new Error("There is nothing to push yet.");
  const base = `/repos/${repo.owner}/${repo.name}`;

  const parent =
    (await branchHead(token, base, repo.defaultBranch)) ?? (await firstCommit(token, repo));

  const blobs = await Promise.all(
    entries.map(async ([path, content]) => {
      const blob = await gh<{ sha: string }>(token, `${base}/git/blobs`, {
        method: "POST",
        // utf-8 rather than base64: these are source files, and it keeps the
        // request readable if it ever has to be debugged.
        body: JSON.stringify({ content, encoding: "utf-8" }),
      }).catch(sessionExpired);
      return { path, mode: "100644" as const, type: "blob" as const, sha: blob.sha };
    }),
  );

  const tree = await gh<{ sha: string }>(token, `${base}/git/trees`, {
    method: "POST",
    body: JSON.stringify({ tree: blobs }),
  });

  const commit = await gh<{ sha: string }>(token, `${base}/git/commits`, {
    method: "POST",
    body: JSON.stringify({
      message: params.message || "Update from DevStation",
      tree: tree.sha,
      parents: [parent],
    }),
  });

  await gh(token, `${base}/git/refs/heads/${repo.defaultBranch}`, {
    method: "PATCH",
    body: JSON.stringify({ sha: commit.sha, force: false }),
  });

  return { owner: repo.owner, name: repo.name, url: repo.url, pushedAt: Date.now() };
}

/** Both steps in one call, for callers that do not show them separately. */
export async function pushApp(params: {
  token: string;
  repoName: string;
  isPrivate: boolean;
  files: Record<string, string>;
  message?: string;
}): Promise<PushTarget> {
  if (Object.keys(params.files).length === 0) throw new Error("There is nothing to push yet.");
  const repo = await createRepo(params);
  return pushFiles({ token: params.token, repo, files: params.files, message: params.message });
}
