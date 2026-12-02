// Turning a GitHub API failure into a sentence a person can act on, without
// passing on internal detail.

/**
 * What the browser is told when a GitHub call fails. GitHub's own short
 * messages are useful ("a branch called x already exists") and pass through;
 * anything that looks like a network or runtime error (URLs, stack frames,
 * socket codes) is logged and replaced, since it can describe the server.
 */
export function githubMessage(e: unknown, fallback: string): string {
  const message = e instanceof Error ? e.message.trim() : "";
  const internal =
    !message ||
    message.length > 200 ||
    /https?:\/\/|\n|\bat\s+\S+\s*\(|fetch failed|socket|timed? ?out|undici/i.test(message) ||
    // Node's socket error codes: ECONNRESET, ENOTFOUND, ETIMEDOUT...
    /\bE[A-Z]{3,}\b/.test(message);
  if (internal) {
    console.error("[devstation] repo-agent GitHub call failed:", e);
    return fallback;
  }
  return message;
}
