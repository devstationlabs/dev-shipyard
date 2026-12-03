import { afterEach, describe, expect, it } from "bun:test";
import { GithubTimeoutError, GithubUnavailableError, githubFetch } from "./github-fetch";
import { githubUser } from "./accounts.server";
import { githubMessage } from "./github-errors";

// GitHub is stubbed at fetch. The point of these: a slow or broken GitHub is
// reported as "unavailable", never as "your token was revoked" (which would
// sign the person out), and never hangs a function until the host kills it.

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** A GitHub that never answers, but does honour the abort signal. */
function hang() {
  globalThis.fetch = ((_: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    })) as typeof fetch;
}

function answer(status: number, body: unknown = {}) {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
}

describe("githubFetch", () => {
  it("gives up after its deadline with a timeout error", async () => {
    hang();
    const started = Date.now();
    const err = await githubFetch("https://api.github.com/user", {}, 50).catch((e) => e);
    expect(err).toBeInstanceOf(GithubTimeoutError);
    expect(err).toBeInstanceOf(GithubUnavailableError);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("still honours the caller's own abort", async () => {
    hang();
    const ctrl = new AbortController();
    const pending = githubFetch("https://api.github.com/user", { signal: ctrl.signal }, 5_000);
    ctrl.abort(new Error("caller gave up"));
    const err = await pending.catch((e) => e);
    expect(err).not.toBeInstanceOf(GithubTimeoutError);
    expect((err as Error).message).toBe("caller gave up");
  });

  it("passes an answer straight through", async () => {
    answer(200, { ok: 1 });
    const res = await githubFetch("https://api.github.com/user");
    expect(await res.json()).toEqual({ ok: 1 });
  });
});

describe("githubUser", () => {
  it("reads the account", async () => {
    answer(200, { id: 7, login: "octo", avatar_url: "a", name: null });
    expect(await githubUser("t")).toEqual({ id: 7, login: "octo", avatarUrl: "a", name: null });
  });

  it("returns null only when GitHub says the token is no good", async () => {
    answer(401, { message: "Bad credentials" });
    expect(await githubUser("t")).toBeNull();
  });

  it("throws 'unavailable' on a GitHub outage instead of reporting a revoked token", async () => {
    answer(502);
    expect(await githubUser("t").catch((e) => e)).toBeInstanceOf(GithubUnavailableError);
  });

  it("throws 'unavailable' when the network fails", async () => {
    globalThis.fetch = (async () => {
      throw new TypeError("fetch failed: ECONNRESET 10.0.0.3:443");
    }) as unknown as typeof fetch;
    const err = await githubUser("t").catch((e) => e);
    expect(err).toBeInstanceOf(GithubUnavailableError);
    // The internal address is not in what the person is shown.
    expect((err as Error).message).not.toContain("10.0.0.3");
  });
});

describe("githubMessage", () => {
  it("keeps GitHub's own short reason and replaces runtime errors", () => {
    expect(githubMessage(new Error("name already exists on this account"), "fallback")).toBe(
      "name already exists on this account",
    );
    expect(
      githubMessage(new TypeError("fetch failed: ECONNREFUSED 10.0.0.3:443"), "fallback"),
    ).toBe("fallback");
  });
});
