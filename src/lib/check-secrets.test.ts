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

  it("flags a Resend key", () => {
    const resend = ["re", "Ab12Cd34", "Ef56Gh78Ij90Kl12Mn34Op56"].join("_");
    expect(findSecrets("mail.ts", `RESEND_API_KEY=${resend}`)).toEqual(["mail.ts:1 Resend key"]);
    expect(findSecrets("x.ts", "const re_render_page = 1;")).toEqual([]);
  });

  it("flags a raw 64-hex key where the line names it a key, not a transaction hash", () => {
    const hex = "ab".repeat(32);
    expect(findSecrets(".env", `SPONSOR_PRIVATE_KEY=0x${hex}`)).toEqual([".env:1 Raw private key"]);
    expect(findSecrets("c.ts", `const privateKey = "0x${hex}";`)).toEqual([
      "c.ts:1 Raw private key",
    ]);
    expect(findSecrets("c.json", `{ "secret": "${hex}" }`)).toEqual(["c.json:1 Raw private key"]);
    // Transaction hashes and block hashes have the same shape: left alone.
    expect(findSecrets("tx.ts", `const txHash = "0x${hex}";`)).toEqual([]);
    expect(findSecrets("doc.md", `Deployed in 0x${hex}.`)).toEqual([]);
    // Longer than a key is not a key.
    expect(findSecrets("c.ts", `privateKey: "0x${hex}ff"`)).toEqual([]);
  });
});
