import { describe, expect, it } from "bun:test";
import { readiness } from "./health.server";

/** A database that answers with `status`, and records what it was sent. */
function db(status: number) {
  const seen: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    seen.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  return { fetcher, seen };
}

const jwt = (role: string) =>
  `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.sig`;

const BASE = {
  NODE_ENV: "production",
  SESSION_SECRET: "s".repeat(32),
  FORTYTWO_API_KEY: "f",
  SUPABASE_URL: "https://x.supabase.co",
  VERCEL: "1",
};

describe("readiness", () => {
  it("fails in production without a session secret, and names it", async () => {
    const h = await readiness({ NODE_ENV: "production" });
    expect(h.ok).toBe(false);
    const secret = h.checks.find((c) => c.name === "session_secret")!;
    expect(secret.ok).toBe(false);
    expect(secret.detail).toContain("SESSION_SECRET");
  });

  it("passes with the required settings, reporting the optional ones", async () => {
    const d = db(200);
    const h = await readiness({ ...BASE, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_abc" }, d.fetcher);
    expect(h.ok).toBe(true);
    expect(h.checks.find((c) => c.name === "shared_rate_limits")?.ok).toBe(false);
    // A secret key goes as the apikey alone.
    expect(d.seen[0].headers).toEqual({ apikey: "sb_secret_abc" });
  });

  it("accepts a legacy service_role key, sent as a bearer token too", async () => {
    const d = db(200);
    const h = await readiness(
      { ...BASE, SUPABASE_SERVICE_ROLE_KEY: jwt("service_role") },
      d.fetcher,
    );
    expect(h.checks.find((c) => c.name === "database")?.ok).toBe(true);
    expect(d.seen[0].headers.authorization).toBe(`Bearer ${jwt("service_role")}`);
  });

  it("fails on a key the database rejects, without asking it twice", async () => {
    const d = db(401);
    const h = await readiness({ ...BASE, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_wrong" }, d.fetcher);
    const check = h.checks.find((c) => c.name === "database")!;
    expect(h.ok).toBe(false);
    expect(check.detail).toContain("rejected");
    expect(check.detail).toContain("Netlify");
    expect(d.seen).toHaveLength(1);
  });

  it("names the JWT signing secret and the public key as the wrong keys, without a request", async () => {
    for (const [value, words] of [
      ["c2VjcmV0LXNpZ25pbmcta2V5LXRoYXQtaXMtbm90LWFuLWFwaS1rZXk=", "not an API key"],
      [jwt("anon"), "public key"],
      ["sb_publishable_abc", "public key"],
    ] as const) {
      const d = db(200);
      const h = await readiness({ ...BASE, SUPABASE_SERVICE_ROLE_KEY: value }, d.fetcher);
      expect(h.checks.find((c) => c.name === "database")?.detail).toContain(words);
      expect(d.seen).toHaveLength(0);
      expect(JSON.stringify(h)).not.toContain(value);
    }
  });

  it("says when the database cannot be reached", async () => {
    const down = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    const h = await readiness({ ...BASE, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_abc" }, down);
    expect(h.checks.find((c) => c.name === "database")?.detail).toContain("could not be reached");
  });

  it("fails without the default model or the database, and names each", async () => {
    const h = await readiness({
      NODE_ENV: "production",
      SESSION_SECRET: "s".repeat(32),
      VERCEL: "1",
    });
    expect(h.ok).toBe(false);
    expect(h.checks.find((c) => c.name === "model")?.detail).toContain("FORTYTWO_API_KEY");
    expect(h.checks.find((c) => c.name === "database")?.detail).toContain(
      "SUPABASE_SERVICE_ROLE_KEY",
    );
  });

  it("never echoes a value", async () => {
    const secret = "very-secret-value-123456789012345";
    const h = await readiness({
      NODE_ENV: "production",
      SESSION_SECRET: secret,
      OPENROUTER_API_KEY: secret,
      UPSTASH_REDIS_REST_URL: "https://x",
      UPSTASH_REDIS_REST_TOKEN: secret,
    });
    expect(JSON.stringify(h)).not.toContain(secret);
  });
});
