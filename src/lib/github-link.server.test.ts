import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { claimCookieHeader, withOwner } from "./coding-agent/claims.server";
import { sealToken } from "./db/connectors.server";
import { linkedGithub } from "./github-link.server";

// The GitHub account the Coding Agent acts with is the one the signed-in
// account connected under Connected accounts: its stored, sealed token,
// checked against GitHub. The database and GitHub are stood in for by fetch.

const OWNER = "0x00000000000000000000000000000000000000cc";
const ENV = ["SESSION_SECRET", "CONNECTOR_KEY", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];
const saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;

beforeAll(() => {
  for (const k of ENV) saved[k] = process.env[k];
  process.env.SESSION_SECRET ??= "test-secret-for-sessions-0123456789";
  process.env.CONNECTOR_KEY = "k".repeat(64);
  process.env.SUPABASE_URL = "https://db.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
});
afterEach(() => {
  globalThis.fetch = realFetch;
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

/** A database holding `stored` as this owner's GitHub grant (or nothing),
 *  and a GitHub that knows `known` tokens. */
function stub(stored: string | null, known = ["gho_tok"]) {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://api.github.com/user") {
      const auth = new Headers(init?.headers).get("authorization") ?? "";
      const token = auth.replace(/^Bearer /, "");
      return known.includes(token)
        ? Response.json({ id: 7, login: "me", avatar_url: "", name: null })
        : new Response("{}", { status: 401 });
    }
    if (url.startsWith("https://db.test/rest/v1/connectors")) {
      const mine = url.includes(`owner=eq.${encodeURIComponent(OWNER)}`);
      return Response.json(
        stored && mine
          ? [
              {
                provider: "github",
                token_enc: sealToken(stored),
                label: "me",
                created_at: new Date().toISOString(),
                status: null,
              },
            ]
          : [],
      );
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

function request(withGrant = true) {
  const cookie = withGrant ? claimCookieHeader(withOwner(null, OWNER)).split(";")[0] : "";
  return new Request("https://devstation.online/api/agent/github/push", {
    headers: cookie ? { cookie } : {},
  });
}

describe("linkedGithub", () => {
  it("uses the GitHub account this account connected", async () => {
    stub("gho_tok");
    const r = await linkedGithub(request());
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.token).toBe("gho_tok");
      expect(r.login).toBe("me");
      expect(r.owner).toBe(OWNER);
    }
  });

  it("asks to connect GitHub when none is connected", async () => {
    stub(null);
    const r = await linkedGithub(request(), "open a pull request");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.status).toBe(401);
      expect(r.message).toContain("Connect GitHub");
    }
  });

  it("asks to connect again when GitHub no longer accepts the token", async () => {
    stub("gho_revoked");
    const r = await linkedGithub(request());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("expired");
  });

  it("refuses with no agent session", async () => {
    stub("gho_tok");
    const r = await linkedGithub(request(false));
    expect(!r.ok && r.reason).toBe("no_grant");
  });
});
