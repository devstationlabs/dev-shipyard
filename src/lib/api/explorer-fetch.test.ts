import { describe, expect, it, afterEach } from "bun:test";
import { fetchExplorer, fallbackEnabled, mayRelax, explorerApiUrl } from "./explorer-fetch";

// These are guardrails, not coverage. Relaxing certificate verification is a
// deliberate, narrow exemption for QIE's expired explorer certificate; the
// danger is that it quietly widens later. Each test pins one edge of it.

const ENV = "EXPLORER_ALLOW_INSECURE_TLS";
const original = process.env[ENV];
afterEach(() => {
  if (original === undefined) delete process.env[ENV];
  else process.env[ENV] = original;
});

describe("fallbackEnabled", () => {
  it("defaults OFF: TLS verification is never skipped unless the operator opts in", () => {
    delete process.env[ENV];
    expect(fallbackEnabled()).toBe(false);
    process.env[ENV] = "";
    expect(fallbackEnabled()).toBe(false);
  });

  it("stays off for anything that is not an explicit yes", () => {
    for (const v of ["0", "false", "off", "no", "maybe", "2", "enable"]) {
      process.env[ENV] = v;
      expect(fallbackEnabled()).toBe(false);
    }
  });

  it("turns on only for an explicit opt-in", () => {
    for (const v of ["1", "true", "TRUE", "yes", "on", " 1 "]) {
      process.env[ENV] = v;
      expect(fallbackEnabled()).toBe(true);
    }
  });

  it("ignores the old default-on variable entirely", () => {
    delete process.env[ENV];
    const old = process.env.EXPLORER_ALLOW_EXPIRED_CERT;
    process.env.EXPLORER_ALLOW_EXPIRED_CERT = "1";
    try {
      expect(fallbackEnabled()).toBe(false);
      expect(mayRelax("https://mainnet.qie.digital/api/v2/stats")).toBe(false);
    } finally {
      if (old === undefined) delete process.env.EXPLORER_ALLOW_EXPIRED_CERT;
      else process.env.EXPLORER_ALLOW_EXPIRED_CERT = old;
    }
  });
});

describe("fetchExplorer scoping", () => {
  it("refuses a bad certificate on a host that is not in our chain config", async () => {
    // The whole point: the exemption is for OUR explorers, not for any host
    // that happens to have an expired certificate.
    await expect(fetchExplorer("https://expired.badssl.com/")).rejects.toThrow();
  }, 30_000);

  // The two below assert what we PERMIT, not what a third party's certificate
  // happens to be doing. They previously called the live QIE explorer and
  // asserted it threw, which only held while QIE's certificate was expired; it
  // was renewed on 2026-09-03 and both started failing without anything in this
  // repo changing.
  it("refuses even a configured host when the operator has not opted in", () => {
    delete process.env[ENV];
    expect(mayRelax("https://mainnet.qie.digital/api/v2/stats")).toBe(false);
    process.env[ENV] = "0";
    expect(mayRelax("https://mainnet.qie.digital/api/v2/stats")).toBe(false);
  });

  it("never retries a write insecurely", () => {
    process.env[ENV] = "1";
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "post"]) {
      expect(mayRelax("https://mainnet.qie.digital/api/v2/stats", method)).toBe(false);
    }
  });

  it("permits a configured host for a read while the fallback is on", () => {
    process.env[ENV] = "1";
    expect(mayRelax("https://mainnet.qie.digital/api/v2/stats")).toBe(true);
    expect(mayRelax("https://mainnet.qie.digital/api/v2/stats", "GET")).toBe(true);
  });

  it("permits nothing for a host outside our chain config", () => {
    process.env[ENV] = "1";
    expect(mayRelax("https://expired.badssl.com/")).toBe(false);
    expect(mayRelax("not a url")).toBe(false);
  });

  it("does not turn a DNS failure into an insecure retry", async () => {
    // Not a certificate problem, so the fallback must not engage at all.
    await expect(
      fetchExplorer("https://no-such-host.mainnet.qie.digital.invalid/api/v2/stats"),
    ).rejects.toThrow();
  }, 30_000);
});

describe("explorerApiUrl (proxy path boundary)", () => {
  const BASE = "https://mainnet.qie.digital";
  const ok = (p: string) => explorerApiUrl(BASE, p);

  it("allows the paths the explorer UI actually uses", () => {
    expect(ok("/stats")).toBe(`${BASE}/api/v2/stats`);
    expect(ok("/stats/charts/transactions")).toBe(`${BASE}/api/v2/stats/charts/transactions`);
    expect(ok("/blocks?type=block")).toBe(`${BASE}/api/v2/blocks?type=block`);
    expect(ok("/addresses/0xAbC0000000000000000000000000000000000001/transactions")).toBe(
      `${BASE}/api/v2/addresses/0xAbC0000000000000000000000000000000000001/transactions`,
    );
    expect(ok("/search?q=foo%2Fbar%20baz")).toBe(`${BASE}/api/v2/search?q=foo%2Fbar%20baz`);
    expect(ok("/transactions?block_number=10&index=5&items_count=50")).not.toBeNull();
    expect(ok("/tokens/")).toBe(`${BASE}/api/v2/tokens/`);
  });

  it("refuses resources outside the allowlist", () => {
    for (const p of ["/admin", "/", "stats", "/statsX", "/config/backend", "/api/v2/stats"]) {
      expect(ok(p)).toBeNull();
    }
  });

  it("refuses plain and percent-encoded dot segments in every spelling", () => {
    for (const p of [
      "/blocks/../../admin",
      "/blocks/./x",
      "/blocks/..",
      "/blocks/%2e%2e/%2e%2e/admin",
      "/blocks/%2E%2E/%2E%2E/admin",
      "/blocks/%2e./%2E./admin",
      "/blocks/.%2e/.%2E/admin",
      "/blocks/%2e/x",
      "/blocks/%252e%252e/%252e%252e/admin",
      "/blocks/%25252e%25252e/admin",
    ]) {
      expect(ok(p)).toBeNull();
    }
  });

  it("refuses encoded or literal separators that a later decoder could split on", () => {
    for (const p of [
      "/blocks/..%2f..%2fadmin",
      "/blocks/%2F",
      "/blocks/x%5c..%5cadmin",
      "/blocks/x\\..\\admin",
      "/blocks/%252f",
      "/blocks//admin",
      "/blocks/x#frag",
    ]) {
      expect(ok(p)).toBeNull();
    }
  });

  it("refuses malformed encoding and control characters", () => {
    for (const p of [
      "/blocks/%zz",
      "/blocks/%",
      "/blocks/%e0%a4",
      "/blocks/a%00b",
      "/blocks/a%0a",
    ]) {
      expect(ok(p)).toBeNull();
    }
    expect(ok("/blocks/a\nb")).toBeNull();
  });

  it("never yields a URL off the explorer origin or outside /api/v2", () => {
    // Fuzz-ish: whatever gets through must land under the allowed prefix.
    const tricky = [
      "/blocks/@evil.com",
      "/blocks/%40evil.com",
      "/search?q=//evil.com",
      "/blocks/:80",
      "/blocks/%2e%2e%3f",
    ];
    for (const p of tricky) {
      const u = ok(p);
      if (u === null) continue;
      const parsed = new URL(u);
      expect(parsed.origin).toBe(BASE);
      expect(parsed.pathname.startsWith("/api/v2/")).toBe(true);
    }
  });
});
