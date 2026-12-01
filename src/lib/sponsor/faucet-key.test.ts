import { describe, expect, test } from "bun:test";
import { parsePrivateKey } from "./faucet-key";

const KEY = "ab".repeat(32);

describe("parsePrivateKey", () => {
  test("accepts the key with or without 0x, ignoring stray whitespace", () => {
    for (const v of [`0x${KEY}`, KEY, `  ${KEY}\n`]) expect(parsePrivateKey(v)).toBe(`0x${KEY}`);
  });

  test("anything else is no key, so the drip is off rather than half-working", () => {
    for (const v of [undefined, "", "0x1234", "not-a-key"]) expect(parsePrivateKey(v)).toBeNull();
  });
});
