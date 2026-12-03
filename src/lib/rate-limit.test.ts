import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  checkRateLimit,
  clientKeyFromRequest,
  ipBucket,
  isGlobalKey,
  MAX_TRACKED_KEYS,
  refundRateLimit,
  resetRateLimitsForTests,
  trackedKeyCounts,
} from "@/lib/rateLimit.server";
import { hashIp } from "@/lib/records/usage.server";

// Test files share one process, and others leave buckets behind.
beforeEach(() => resetRateLimitsForTests());
afterEach(() => resetRateLimitsForTests());

describe("the in-memory limiter's store", () => {
  test("a flood of per-client keys cannot flush a global bucket", () => {
    // Synchronous from here, so nothing left by another file can land midway.
    resetRateLimitsForTests();
    for (let i = 0; i < 3; i++) expect(checkRateLimit("ai:global", 3, 60_000)).toBe(true);
    expect(checkRateLimit("ai:global", 3, 60_000)).toBe(false);
    for (let i = 0; i < MAX_TRACKED_KEYS * 2; i++) checkRateLimit(`ai:ip:10.0.${i}`, 5, 60_000);
    // Still full: the global bucket was never evicted.
    expect(checkRateLimit("ai:global", 3, 60_000)).toBe(false);
    expect(trackedKeyCounts()).toEqual({ client: MAX_TRACKED_KEYS, global: 1 });
  });

  test("per-client keys are evicted least recently used, not oldest created", () => {
    checkRateLimit("k:busy", 1, 60_000); // the busy client is full
    for (let i = 0; i < MAX_TRACKED_KEYS - 1; i++) {
      checkRateLimit(`k:${i}`, 5, 60_000);
      // It keeps calling, so it stays recently used.
      if (i % 1000 === 0) expect(checkRateLimit("k:busy", 1, 60_000)).toBe(false);
    }
    expect(checkRateLimit("k:busy", 1, 60_000)).toBe(false);
    for (let i = 0; i < 100; i++) checkRateLimit(`k:new:${i}`, 5, 60_000);
    // Not evicted, so not reset to a fresh allowance.
    expect(checkRateLimit("k:busy", 1, 60_000)).toBe(false);
    // The idle k:0 was.
    expect(checkRateLimit("k:0", 1, 60_000)).toBe(true);
  });

  test("refunds reach global buckets too", () => {
    expect(checkRateLimit("drip:global", 1, 60_000)).toBe(true);
    expect(checkRateLimit("drip:global", 1, 60_000)).toBe(false);
    refundRateLimit("drip:global");
    expect(checkRateLimit("drip:global", 1, 60_000)).toBe(true);
  });

  test("which keys are global", () => {
    expect(isGlobalKey("ai:global")).toBe(true);
    expect(isGlobalKey("topup:global")).toBe(true);
    expect(isGlobalKey("ai:ip:1.2.3.4")).toBe(false);
    expect(isGlobalKey("ai:wallet:0xglobal")).toBe(false);
  });
});

describe("IPv6 clients are keyed on their /64", () => {
  test("ipBucket", () => {
    expect(ipBucket("203.0.113.9")).toBe("203.0.113.9");
    expect(ipBucket("2001:db8:aa:bb:1:2:3:4")).toBe("2001:db8:aa:bb::/64");
    expect(ipBucket("2001:0DB8:00aa:00bb:ffff::1")).toBe("2001:db8:aa:bb::/64");
    expect(ipBucket("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(ipBucket("::1")).toBe("0:0:0:0::/64");
    expect(ipBucket("[2001:db8:1:2::9]")).toBe("2001:db8:1:2::/64");
    expect(ipBucket("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(ipBucket("::ffff:198.51.100.7")).toBe("198.51.100.7");
    expect(ipBucket("64:ff9b::198.51.100.7")).toBe("64:ff9b:0:0::/64");
    expect(ipBucket(" unknown ")).toBe("unknown");
    expect(ipBucket("1:2:3")).toBe("1:2:3");
  });

  test("two addresses in one /64 are one client to the limiter", () => {
    const req = (ip: string) => new Request("https://x/", { headers: { "x-forwarded-for": ip } });
    const a = clientKeyFromRequest(req("2001:db8:5:6::1"));
    const b = clientKeyFromRequest(req("2001:db8:5:6:dead:beef:0:2"));
    const c = clientKeyFromRequest(req("2001:db8:5:7::1"));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  test("and one address to the daily quotas", async () => {
    expect(await hashIp("2001:db8:5:6::1")).toBe(await hashIp("2001:db8:5:6:ffff:1:2:3"));
    expect(await hashIp("2001:db8:5:6::1")).not.toBe(await hashIp("2001:db8:5:7::1"));
    expect(await hashIp("1.2.3.4")).not.toBe(await hashIp("1.2.3.5"));
  });
});
