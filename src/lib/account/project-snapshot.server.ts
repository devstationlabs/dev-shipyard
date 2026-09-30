import type { SupabaseClient } from "@supabase/supabase-js";

const BUCKET = "project-snapshots";
const excludedPath = /(^|\/)(\.env(?:\..*)?|\.npmrc|\.pypirc|\.netrc|id_(?:rsa|ed25519)|(?:private|secret)[-_]?(?:key|keys?)\b|node_modules|\.git)(\/|$)/i;
const secretContent = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\b(?:ghp_|github_pat_|sk_live_|sk_test_|sb_secret_)[A-Za-z0-9_-]{12,}/;

/** Remove credential files and obvious embedded tokens before code reaches the agent. */
export function safeProjectFiles(files: Record<string, string>) {
  const safe: Record<string, string> = {};
  for (const [path, content] of Object.entries(files)) {
    if (!path || path.startsWith("/") || path.includes("..") || excludedPath.test(path) || typeof content !== "string" || secretContent.test(content)) continue;
    safe[path] = content;
  }
  return safe;
}

/** Save generated source so a project survives runner expiry. Never copy credential files. */
export async function saveProjectSnapshot(db: SupabaseClient, projectId: string, files: Record<string, string>) {
  const safe = safeProjectFiles(files);
  const payload = JSON.stringify({ version: 1, files: safe });
  if (Buffer.byteLength(payload) > 18_000_000) throw new Error("Project snapshot exceeds the storage limit");
  const { error } = await db.storage.from(BUCKET).upload(`${projectId}/source.json`, Buffer.from(payload), {
    contentType: "application/json", upsert: true, cacheControl: "no-store",
  });
  if (error) throw new Error(`Project files could not be saved: ${error.message}`);
  return Object.keys(safe).length;
}

export async function loadProjectSnapshot(db: SupabaseClient, projectId: string): Promise<Record<string, string> | null> {
  const { data, error } = await db.storage.from(BUCKET).download(`${projectId}/source.json`);
  if (error || !data) return null;
  const snapshot = JSON.parse(await data.text()) as { version?: unknown; files?: unknown };
  if (snapshot.version !== 1 || !snapshot.files || typeof snapshot.files !== "object" || Array.isArray(snapshot.files)) return null;
  return snapshot.files as Record<string, string>;
}
