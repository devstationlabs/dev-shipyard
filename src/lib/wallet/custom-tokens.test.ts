import { describe, expect, test } from "bun:test";
import {
  MAX_CUSTOM_TOKENS,
  cleanToken,
  parseSaved,
  withToken,
  withoutToken,
} from "./custom-tokens";

const A = "0x00000000000000000000000000000000000000aa" as const;
const B = "0x00000000000000000000000000000000000000Bb" as const;
const tok = (address: `0x${string}`, symbol = "TKN") => ({
  address,
  symbol,
  name: "Token",
  decimals: 18,
});

describe("cleanToken", () => {
  test("keeps a well-formed token", () => {
    expect(cleanToken(tok(A))).toEqual(tok(A));
  });
  test("refuses a bad address, decimals or empty symbol", () => {
    expect(cleanToken({ ...tok(A), address: "0x12" })).toBeNull();
    expect(cleanToken({ ...tok(A), decimals: 99 })).toBeNull();
    expect(cleanToken({ ...tok(A), decimals: 1.5 })).toBeNull();
    expect(cleanToken({ ...tok(A), symbol: "  " })).toBeNull();
  });
  test("trims long and control-character text, and falls back to the symbol for a name", () => {
    const t = cleanToken({
      address: A,
      symbol: "A\u0007VERYLONGSYMBOLNAME",
      name: "",
      decimals: "6",
    });
    expect(t).toEqual({ address: A, symbol: "AVERYLONGSYM", name: "AVERYLONGSYM", decimals: 6 });
  });
});

describe("parseSaved", () => {
  test("survives junk", () => {
    expect(parseSaved(null)).toEqual({});
    expect(parseSaved("not json")).toEqual({});
    expect(parseSaved("[]")).toEqual({});
  });
  test("keeps only well-formed tokens under numeric networks", () => {
    const raw = JSON.stringify({ "1990": [tok(A), { address: "nope" }], x: [tok(B)] });
    expect(parseSaved(raw)).toEqual({ "1990": [tok(A)] });
  });
});

describe("withToken / withoutToken", () => {
  test("adds once, case-insensitively", () => {
    const one = withToken([], tok(A));
    expect(one.ok).toBe(true);
    if (!one.ok) return;
    const again = withToken(one.list, tok(A.toUpperCase().replace("0X", "0x") as `0x${string}`));
    expect(again.ok).toBe(false);
  });
  test("caps the list", () => {
    const list = Array.from({ length: MAX_CUSTOM_TOKENS }, (_, i) =>
      tok(`0x${i.toString(16).padStart(40, "0")}` as `0x${string}`),
    );
    expect(withToken(list, tok(B)).ok).toBe(false);
  });
  test("removes by address, case-insensitively", () => {
    expect(withoutToken([tok(A), tok(B)], B.toLowerCase())).toEqual([tok(A)]);
  });
});
