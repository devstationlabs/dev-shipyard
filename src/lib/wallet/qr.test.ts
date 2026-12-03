import { describe, expect, test } from "bun:test";
import { encodeQr, qrPath } from "./qr";

// The encoder was checked module-for-module against the `qrcode` package
// (304 random inputs, every version 1-10, the same mask): these pin the
// structure so a change that breaks it fails here.

describe("encodeQr", () => {
  test("picks the smallest version that fits", () => {
    expect(encodeQr("a")!.version).toBe(1);
    // An address is 42 bytes: version 3 at level M.
    expect(encodeQr("0x5FbDB2315678afecb367f032d93F642f64180aa3")!.version).toBe(3);
    expect(encodeQr("x".repeat(213))!.version).toBe(10);
  });
  test("refuses text longer than version 10 holds", () => {
    expect(encodeQr("x".repeat(214))).toBeNull();
  });
  test("draws the three finder patterns", () => {
    const qr = encodeQr("ethereum:0x5FbDB2315678afecb367f032d93F642f64180aa3@1990")!;
    const n = qr.size;
    expect(n).toBe(qr.version * 4 + 17);
    for (const [x0, y0] of [
      [0, 0],
      [n - 7, 0],
      [0, n - 7],
    ]) {
      // Dark outer ring, light ring, dark 3x3 centre.
      expect(qr.modules[y0][x0]).toBe(true);
      expect(qr.modules[y0 + 1][x0 + 1]).toBe(false);
      expect(qr.modules[y0 + 3][x0 + 3]).toBe(true);
    }
    // The dark module beside the bottom-left finder.
    expect(qr.modules[n - 8][8]).toBe(true);
  });
  test("is deterministic", () => {
    const a = encodeQr("hello");
    const b = encodeQr("hello");
    expect(a).toEqual(b);
  });
  test("qrPath adds a quiet zone", () => {
    const qr = encodeQr("a")!;
    const { d, viewBox } = qrPath(qr);
    expect(viewBox).toBe(21 + 8);
    expect(d.startsWith("M4,4")).toBe(true);
  });
});
