// Every server-side call to github.com and api.github.com goes through here,
// so none can hang: GitHub having a slow minute used to hold a function until
// the host killed it, and the person saw a blank failure instead of a reason.

export const GITHUB_TIMEOUT_MS = 10_000;

/** GitHub could not be reached or answered with a server error: not a
 *  verdict on the token. Its message is safe to show. */
export class GithubUnavailableError extends Error {
  constructor(message = "GitHub could not be reached just now. Try again in a minute.") {
    super(message);
    this.name = "GithubUnavailableError";
  }
}

/** GitHub did not answer in time. Its message is safe to show. */
export class GithubTimeoutError extends GithubUnavailableError {
  constructor() {
    super("GitHub did not answer in time. Try again in a minute.");
    this.name = "GithubTimeoutError";
  }
}

function isTimeout(e: unknown): boolean {
  return (
    e instanceof Error &&
    (e.name === "TimeoutError" || (e.name === "AbortError" && /timeout/i.test(e.message)))
  );
}

/**
 * fetch with a deadline (default 10 s), covering the body as well as the
 * headers when the body is read before it passes. A timeout rejects with
 * GithubTimeoutError; a caller's own abort signal still works.
 */
export async function githubFetch(
  input: string | URL,
  init: RequestInit = {},
  timeoutMs = GITHUB_TIMEOUT_MS,
): Promise<Response> {
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
  try {
    return await fetch(input, { ...init, signal });
  } catch (e) {
    if (isTimeout(e) || deadline.aborted) throw new GithubTimeoutError();
    throw e;
  }
}

/** Reads a response body, turning a deadline that passes mid-body into
 *  GithubTimeoutError too. */
export async function readGithub<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (e) {
    if (isTimeout(e)) throw new GithubTimeoutError();
    throw e;
  }
}
