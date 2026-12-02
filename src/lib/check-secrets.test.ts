import { describe, expect, it } from "bun:test";
import { findSecrets } from "../../scripts/check-secrets";

// Fixtures assembled at runtime, for the reason the guard exists.
const gh = ["ghp", "A".repeat(36)].join("_");
const or = ["sk", "or", "v1", "f".repeat(40)].join("-");

describe("credential guard", () => {
  it("flags token-shaped strings with their line", () => {
    expect(findSecrets("a.ts", `ok\nconst t = "${gh}";`)).toEqual(["a.ts:2 GitHub token"]);
    expect(findSecrets("b.ts", or)).toEqual(["b.ts:1 OpenRouter key"]);
  });

  it("leaves ordinary code and short prefixes alone", () => {
    expect(findSecrets("c.ts", 'const p = "sk-or"; // ghp_ prefix only')).toEqual([]);
  });
});
