// Import contracts from a public GitHub repository into the editor.
//
// Accepts a repository, a folder or a single file, as a github.com URL, a
// raw.githubusercontent.com URL or "owner/repo". Runs in the browser against
// GitHub's public API (no sign-in; 60 requests an hour per visitor, and an
// import costs two) and raw.githubusercontent.com.
//
// Only Solidity sources come across. Foundry and Hardhat tests, scripts and
// vendored libraries are left out: the editor compiles every .sol file
// together, and their imports (forge-std, hardhat/console.sol) cannot be
// resolved in the browser. OpenZeppelin imports can, from the CDN.

export interface GithubTarget {
  owner: string;
  repo: string;
  /** Branch, tag or commit; undefined means the default branch. */
  ref?: string;
  /** Folder or file inside the repository, "" for the whole repository. */
  path: string;
  kind: "dir" | "file";
}

const NAME = /^[A-Za-z0-9_.-]+$/;

export function parseGithubUrl(input: string): GithubTarget | null {
  const raw = input.trim().replace(/\.git$/, "");
  let parts: string[];
  try {
    const url = new URL(raw.includes("://") ? raw : `https://github.com/${raw}`);
    if (url.hostname === "raw.githubusercontent.com") {
      // /owner/repo/ref/path...
      const [owner, repo, ref, ...rest] = url.pathname.split("/").filter(Boolean);
      if (!owner || !repo || !ref || rest.length === 0) return null;
      if (!NAME.test(owner) || !NAME.test(repo)) return null;
      return { owner, repo, ref, path: rest.join("/"), kind: "file" };
    }
    if (url.hostname !== "github.com" && url.hostname !== "www.github.com") return null;
    parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  const [owner, repo, mode, ref, ...rest] = parts;
  if (!owner || !repo || !NAME.test(owner) || !NAME.test(repo)) return null;
  if (!mode) return { owner, repo, path: "", kind: "dir" };
  if ((mode === "tree" || mode === "blob") && ref) {
    return { owner, repo, ref, path: rest.join("/"), kind: mode === "blob" ? "file" : "dir" };
  }
  return null;
}

/** Sources worth importing from a repository tree. */
export function pickSources(paths: string[], under: string): string[] {
  const prefix = under ? `${under.replace(/\/+$/, "")}/` : "";
  const skipDir = /(^|\/)(test|tests|script|scripts|lib|node_modules|cache|out|artifacts)\//;
  return paths
    .filter((p) => p.startsWith(prefix) && p.endsWith(".sol"))
    .filter((p) => !/\.(t|s)\.sol$/.test(p) && !skipDir.test(p.slice(prefix.length)))
    .sort();
}

export const IMPORT_MAX_FILES = 40;
export const IMPORT_MAX_BYTES = 400_000;

export interface GithubImport {
  /** Paths are relative to the imported folder. */
  entries: Array<{ path: string; content: string }>;
  label: string;
  /** Sources found but not imported (over the limits). */
  skipped: number;
}

type Fetch = typeof fetch;

async function json<T>(f: Fetch, url: string): Promise<T> {
  const res = await f(url, { headers: { accept: "application/vnd.github+json" } });
  if (res.status === 404)
    throw new Error("Not found. Is the repository public, and the URL right?");
  if (res.status === 403 || res.status === 429) {
    throw new Error("GitHub's rate limit for this connection is used up. Try again in an hour.");
  }
  if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
  return (await res.json()) as T;
}

async function rawFile(f: Fetch, t: GithubTarget, ref: string, path: string): Promise<string> {
  const url = `https://raw.githubusercontent.com/${t.owner}/${t.repo}/${encodeURIComponent(ref)}/${path
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;
  const res = await f(url);
  if (!res.ok) throw new Error(`Could not read ${path} (${res.status}).`);
  return res.text();
}

export async function importFromGithub(input: string, f: Fetch = fetch): Promise<GithubImport> {
  const t = parseGithubUrl(input);
  if (!t) throw new Error("That is not a GitHub repository, folder or file URL.");
  const api = `https://api.github.com/repos/${t.owner}/${t.repo}`;
  const ref = t.ref ?? (await json<{ default_branch: string }>(f, api)).default_branch;
  const label = `${t.owner}/${t.repo}${t.path ? `/${t.path}` : ""}`;

  if (t.kind === "file") {
    if (!t.path.endsWith(".sol")) throw new Error("Only Solidity (.sol) files can be imported.");
    const content = await rawFile(f, t, ref, t.path);
    return { entries: [{ path: t.path.split("/").pop()!, content }], label, skipped: 0 };
  }

  const tree = await json<{
    tree: Array<{ path: string; type: string; size?: number }>;
    truncated?: boolean;
  }>(f, `${api}/git/trees/${encodeURIComponent(ref)}?recursive=1`);
  const sizes = new Map(tree.tree.map((n) => [n.path, n.size ?? 0]));
  const all = pickSources(
    tree.tree.filter((n) => n.type === "blob").map((n) => n.path),
    t.path,
  );
  if (all.length === 0)
    throw new Error("No Solidity sources there (tests and scripts are left out).");
  const chosen: string[] = [];
  let bytes = 0;
  for (const p of all) {
    const size = sizes.get(p) ?? 0;
    if (chosen.length >= IMPORT_MAX_FILES || bytes + size > IMPORT_MAX_BYTES) break;
    chosen.push(p);
    bytes += size;
  }
  const prefix = t.path ? `${t.path.replace(/\/+$/, "")}/` : "";
  const entries: GithubImport["entries"] = [];
  // A few at a time: GitHub's raw host throttles bursts.
  for (let i = 0; i < chosen.length; i += 6) {
    const batch = chosen.slice(i, i + 6);
    const contents = await Promise.all(batch.map((p) => rawFile(f, t, ref, p)));
    batch.forEach((p, j) => entries.push({ path: p.slice(prefix.length), content: contents[j] }));
  }
  return { entries, label, skipped: all.length - chosen.length };
}
