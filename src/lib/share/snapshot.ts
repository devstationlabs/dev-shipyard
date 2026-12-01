// A shared project: a snapshot of editor files behind a link.
//
// The id is derived from the content (sha-256), so sharing the same files
// twice gives the same link, nothing is stored twice, and links cannot be
// enumerated. Only text files, at sane sizes, with clean relative paths: the
// snapshot is opened in other people's editors.

export const SHARE_MAX_FILES = 80;
export const SHARE_MAX_BYTES = 400_000;
export const SHARE_MAX_NAME = 80;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f]/g;

export interface ShareSnapshot {
  name: string;
  /** File to open first. */
  main: string;
  files: Record<string, string>;
}

/** A relative path with no "..", no leading slash, no backslashes. */
export function cleanPath(path: string): string | null {
  const p = path.trim().replace(/^\.?\/+/, "");
  if (!p || p.length > 200 || p.includes("\\") || p.includes("\0")) return null;
  const parts = p.split("/");
  if (parts.some((s) => s === "" || s === "." || s === "..")) return null;
  return parts.join("/");
}

/** A snapshot fit to store, or the reason it is not. */
export function checkSnapshot(
  input: unknown,
): { ok: true; snapshot: ShareSnapshot } | { ok: false; reason: string } {
  const v = input as Partial<ShareSnapshot> | null;
  if (!v || typeof v !== "object" || !v.files || typeof v.files !== "object") {
    return { ok: false, reason: "No files to share." };
  }
  const files: Record<string, string> = {};
  let bytes = 0;
  for (const [raw, content] of Object.entries(v.files)) {
    const path = cleanPath(raw);
    if (!path) return { ok: false, reason: `Bad file path: ${raw.slice(0, 60)}` };
    if (typeof content !== "string") return { ok: false, reason: `${path} is not text.` };
    bytes += new TextEncoder().encode(content).length;
    files[path] = content;
  }
  const count = Object.keys(files).length;
  if (count === 0) return { ok: false, reason: "No files to share." };
  if (count > SHARE_MAX_FILES) {
    return { ok: false, reason: `Too many files (${count}; the most is ${SHARE_MAX_FILES}).` };
  }
  if (bytes > SHARE_MAX_BYTES) {
    return {
      ok: false,
      reason: `Too large (${Math.round(bytes / 1000)} KB; the most is ${SHARE_MAX_BYTES / 1000} KB).`,
    };
  }
  const main = cleanPath(String(v.main ?? "")) ?? "";
  const name = String(v.name ?? "")
    .replace(CONTROL, "")
    .trim()
    .slice(0, SHARE_MAX_NAME);
  // Sorted, so the default does not depend on the order files arrived in
  // (the id is derived from the snapshot, main file included).
  const sorted = Object.keys(files).sort();
  return {
    ok: true,
    snapshot: {
      name: name || "Shared project",
      main:
        files[main] !== undefined ? main : (sorted.find((f) => f.endsWith(".sol")) ?? sorted[0]),
      files,
    },
  };
}

/** The same JSON for the same project, whatever order the files came in. */
export function canonical(s: ShareSnapshot): string {
  const files = Object.fromEntries(
    Object.keys(s.files)
      .sort()
      .map((k) => [k, s.files[k]]),
  );
  return JSON.stringify({ name: s.name, main: s.main, files });
}

const ALPHABET = "0123456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";

/** 12 characters of the content hash: about 70 bits, far beyond guessing. */
export async function shareId(s: ShareSnapshot): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(s))),
  );
  let id = "";
  for (let i = 0; i < 12; i++) id += ALPHABET[digest[i] % ALPHABET.length];
  return id;
}

export const SHARE_ID = /^[0-9a-zA-Z]{12}$/;

/** Where a shared project goes in the editor: its own folder, so opening a
 *  link never overwrites the learner's files. */
export function importFolder(name: string, id: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `shared/${slug || "project"}-${id.slice(0, 6)}`;
}
