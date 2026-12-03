import { describe, expect, test } from "bun:test";
import {
  formatAmount,
  formatUsd,
  parseAmount,
  paymentUri,
  recipientKind,
  usdValue,
} from "./amounts";

describe("parseAmount", () => {
  test("reads decimals into base units", () => {
    expect(parseAmount("1.5", 18)).toEqual({ ok: true, value: 1_500_000_000_000_000_000n });
    expect(parseAmount(".25", 6)).toEqual({ ok: true, value: 250_000n });
    expect(parseAmount("1,000", 0)).toEqual({ ok: true, value: 1000n });
    expect(parseAmount(" 2. ", 6)).toEqual({ ok: true, value: 2_000_000n });
  });
  test("refuses what is not an amount", () => {
    for (const t of ["", "abc", "1e3", "-1", "1.2.3", "0x10"])
      expect(parseAmount(t, 18).ok).toBe(false);
    expect(parseAmount("0", 18).ok).toBe(false);
    expect(parseAmount("0.000", 18).ok).toBe(false);
  });
  test("refuses more decimals than the token has", () => {
    const r = parseAmount("0.1234567", 6);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain("6 decimal");
  });
});

describe("formatAmount", () => {
  test("rounds down to four decimals and trims zeros", () => {
    expect(formatAmount(1_234_567_890_000_000_000n, 18)).toBe("1.2345");
    expect(formatAmount(2_000_000_000_000_000_000n, 18)).toBe("2");
    expect(formatAmount(0n, 18)).toBe("0");
  });
  test("groups thousands", () => {
    expect(formatAmount(1_234_567n * 10n ** 18n, 18)).toBe("1,234,567");
  });
  test("says when an amount is too small to show", () => {
    expect(formatAmount(1n, 18)).toBe("<0.0001");
  });
  test("works for tokens without decimals", () => {
    expect(formatAmount(42n, 0)).toBe("42");
  });
});

describe("usd", () => {
  test("multiplies by the rate", () => {
    expect(usdValue(2n * 10n ** 18n, 18, "1.5")).toBe(3);
    expect(usdValue(1n, 18, null)).toBeNull();
    expect(usdValue(1n, 18, "nope")).toBeNull();
    expect(formatUsd(3)).toBe("$3.00");
    expect(formatUsd(0.001)).toBe("<$0.01");
  });
});

describe("recipientKind", () => {
  test("tells addresses, QIE IDs and junk apart", () => {
    expect(recipientKind("0x5FbDB2315678afecb367f032d93F642f64180aa3")).toBe("address");
    expect(recipientKind(" Alice.QIE ")).toBe("qie");
    expect(recipientKind("alice")).toBe("invalid");
    expect(recipientKind("a.b.qie")).toBe("invalid");
    expect(recipientKind("0x123")).toBe("invalid");
  });
});

test("paymentUri", () => {
  expect(paymentUri("0xabc", 1990)).toBe("ethereum:0xabc@1990");
});
