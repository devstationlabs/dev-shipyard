import { describe, expect, test } from "bun:test";
import { parseArg, parseArgs, tryParseArgs } from "./abiArgParser";

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";

describe("parseArg", () => {
  test("scalar uint/int/address/bool/bytes", () => {
    expect(parseArg("42", "uint256")).toBe(42n);
    expect(parseArg("-5", "int128")).toBe(-5n);
    expect(parseArg(A, "address")).toBe(A);
    expect(parseArg("true", "bool")).toBe(true);
    expect(parseArg("false", "bool")).toBe(false);
    expect(parseArg("0x1234", "bytes")).toBe("0x1234");
    expect(parseArg("0x12345678", "bytes4")).toBe("0x12345678");
  });

  test("an empty number is an error, not a silent 0", () => {
    expect(() => parseArg("", "uint256")).toThrow("Enter a number");
    expect(() => parseArg("   ", "int8")).toThrow("Enter a number");
    expect(() => parseArg("1.5", "uint256")).toThrow("not a whole number");
  });

  test("integers are range-checked against their bit width", () => {
    expect(parseArg("255", "uint8")).toBe(255n);
    expect(() => parseArg("256", "uint8")).toThrow("Out of range");
    expect(() => parseArg("-1", "uint256")).toThrow("Must not be negative");
    expect(parseArg("-128", "int8")).toBe(-128n);
    expect(() => parseArg("-129", "int8")).toThrow("Out of range");
    expect(() => parseArg("128", "int8")).toThrow("Out of range");
    expect(parseArg((2n ** 256n - 1n).toString(), "uint256")).toBe(2n ** 256n - 1n);
    expect(() => parseArg((2n ** 256n).toString(), "uint")).toThrow("Out of range");
  });

  test("addresses are validated, including a bad checksum", () => {
    expect(() => parseArg("", "address")).toThrow("Enter an address");
    expect(() => parseArg("0xabc", "address")).toThrow("not a valid address");
    // Valid checksum passes, the same address with one case flipped does not.
    const good = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
    expect(parseArg(good, "address")).toBe(good);
    expect(() => parseArg("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD", "address")).toThrow();
  });

  test("bool accepts any case and rejects anything else", () => {
    expect(parseArg("TRUE", "bool")).toBe(true);
    expect(parseArg(" False ", "bool")).toBe(false);
    expect(() => parseArg("yes", "bool")).toThrow('"true" or "false"');
    // An untouched toggle is off.
    expect(parseArg("", "bool")).toBe(false);
  });

  test("single-case addresses carry no checksum and are accepted", () => {
    const lower = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";
    expect(parseArg(lower, "address")).toBe(lower);
    expect(parseArg(`0x${lower.slice(2).toUpperCase()}`, "address")).toBeTruthy();
    // A mixed-case address with a broken checksum is still a typo.
    expect(() => parseArg("0xD8da6bf26964af9d7eed9e03e53415d37aa96045", "address")).toThrow();
  });

  // Regression test: "uint256[]" and "int128[]" both start with "uint"/"int",
  // so a naive `type.startsWith("uint")` check (checked before the array
  // case) would route array input straight into BigInt(v) and throw. The
  // array branch must be checked first.
  test("numeric arrays are NOT coerced via BigInt(wholeString)", () => {
    expect(parseArg("[1,2,3]", "uint256[]")).toEqual([1n, 2n, 3n]);
    expect(parseArg("1,2,3", "uint256[]")).toEqual([1n, 2n, 3n]);
    expect(parseArg("[10,-20]", "int64[]")).toEqual([10n, -20n]);
    expect(parseArg("", "uint256[]")).toEqual([]);
  });

  test("an array names the bad item", () => {
    expect(() => parseArg("1,,3", "uint256[]")).toThrow("item 2: Enter a number");
    expect(() => parseArg("[1, 2", "uint256[]")).toThrow("Not a valid JSON array");
  });

  test("large JSON numbers that lost precision are refused", () => {
    expect(() => parseArg("[12345678901234567890]", "uint256[]")).toThrow("wrap it in quotes");
    expect(parseArg('["12345678901234567890"]', "uint256[]")).toEqual([12345678901234567890n]);
  });

  test("address arrays", () => {
    expect(parseArg(`["${A}","${B}"]`, "address[]")).toEqual([A, B]);
    expect(parseArg(`${A},${B}`, "address[]")).toEqual([A, B]);
    expect(() => parseArg(`${A},0xbbb`, "address[]")).toThrow("item 2");
  });

  test("fixed-size and nested arrays", () => {
    expect(parseArg("[1,2,3]", "uint256[3]")).toEqual([1n, 2n, 3n]);
    expect(parseArg("1,2,3", "uint256[3]")).toEqual([1n, 2n, 3n]);
    expect(() => parseArg("[1,2]", "uint256[3]")).toThrow("Expected exactly 3 items, got 2");
    expect(parseArg("[[1,2],[3,4]]", "uint8[2][]")).toEqual([
      [1n, 2n],
      [3n, 4n],
    ]);
    expect(parseArg("[[1,2,3],[4,5,6]]", "uint256[3][2]")).toEqual([
      [1n, 2n, 3n],
      [4n, 5n, 6n],
    ]);
    expect(() => parseArg("[[1,2],[3]]", "uint8[2][]")).toThrow("item 2: Expected exactly 2");
    expect(() => parseArg("1,2", "uint8[2][]")).toThrow("JSON array");
  });

  test("tuples, as a JSON array or object", () => {
    const components = [
      { name: "who", type: "address" },
      { name: "amount", type: "uint96" },
      { name: "tags", type: "bytes4[]" },
    ];
    expect(parseArg(`["${A}", 5, ["0x01020304"]]`, "tuple", components)).toEqual([
      A,
      5n,
      ["0x01020304"],
    ]);
    expect(parseArg(`{"who":"${A}","amount":"7","tags":[]}`, "tuple", components)).toEqual([
      A,
      7n,
      [],
    ]);
    expect(() => parseArg(`{"who":"${A}"}`, "tuple", components)).toThrow("amount: missing");
    expect(parseArg(`[["${A}",1,[]],["${B}",2,[]]]`, "tuple[]", components)).toEqual([
      [A, 1n, []],
      [B, 2n, []],
    ]);
  });

  test("bytesN must be exactly N bytes", () => {
    expect(() => parseArg("0xdead", "bytes32")).toThrow("Expected 32 bytes");
    expect(() => parseArg("0x1234", "bytes4")).toThrow("Expected 4 bytes");
    expect(() => parseArg("0xzz", "bytes1")).toThrow("not valid hex");
    expect(parseArg(`0x${"ab".repeat(32)}`, "bytes32")).toBe(`0x${"ab".repeat(32)}`);
  });

  test("bytes32 encodes a short string, but never truncates a long one", () => {
    const encoded = parseArg("hi", "bytes32") as string;
    expect(encoded.startsWith("0x6869")).toBe(true);
    expect(encoded.length).toBe(66); // 0x + 64 hex chars
    expect(() => parseArg("x".repeat(33), "bytes32")).toThrow("bytes32 holds 32");
  });

  test("dynamic bytes must be even-length hex", () => {
    expect(parseArg("", "bytes")).toBe("0x");
    expect(() => parseArg("0x123", "bytes")).toThrow("not valid");
    expect(() => parseArg("hello", "bytes")).toThrow("not valid");
  });

  test("falls back to the raw string for unrecognized types", () => {
    expect(parseArg("hello", "string")).toBe("hello");
  });
});

describe("parseArgs", () => {
  test("maps positional inputs in order, using arg{i} for unnamed params", () => {
    const inputs = [
      { name: "to", type: "address" },
      { name: "", type: "uint256" },
    ];
    const result = parseArgs(inputs, { to: A, arg1: "5" });
    expect(result).toEqual([A, 5n]);
  });

  test("labels the failure with the argument it came from", () => {
    expect(() => parseArgs([{ name: "supply", type: "uint256" }], {})).toThrow(
      "supply: Enter a number",
    );
  });
});

describe("tryParseArgs", () => {
  test("collects one error per bad argument", () => {
    const res = tryParseArgs(
      [
        { name: "owner", type: "address" },
        { name: "supply", type: "uint256" },
        { name: "label", type: "string" },
      ],
      { owner: "0x123", supply: "", label: "" },
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(Object.keys(res.errors)).toEqual(["owner", "supply"]);
  });

  test("returns the parsed args when everything is valid", () => {
    expect(tryParseArgs([{ name: "n", type: "uint8" }], { n: "3" })).toEqual({
      ok: true,
      args: [3n],
    });
  });
});
