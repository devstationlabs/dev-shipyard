import { describe, expect, it } from "bun:test";
import { english, generateMnemonic } from "viem/accounts";
import { mnemonicError, normalizeMnemonic } from "./vault";

// A well-known valid test vector (BIP-39 "abandon … about").
const VALID =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

describe("seed phrase import validation", () => {
  it("accepts a valid phrase, including freshly generated ones", () => {
    expect(mnemonicError(VALID)).toBeNull();
    expect(mnemonicError(generateMnemonic(english))).toBeNull();
    expect(mnemonicError(generateMnemonic(english, 256))).toBeNull();
  });

  it("normalises newlines, repeated spaces and case", () => {
    const messy = `  ${VALID.split(" ").join("\n").toUpperCase().replace("\nABOUT", "   about")}  `;
    expect(normalizeMnemonic(messy)).toBe(VALID);
    expect(mnemonicError(messy)).toBeNull();
  });

  it("rejects a bad checksum (right words, wrong last word)", () => {
    const bad = VALID.replace(/about$/, "abandon");
    expect(mnemonicError(bad)).toContain("checksum");
  });

  it("rejects words outside the list and the wrong word count", () => {
    expect(mnemonicError(VALID.replace(/about$/, "abuot"))).toContain("abuot");
    expect(mnemonicError("abandon abandon")).toContain("12 or 24 words");
    expect(mnemonicError("")).toContain("got 0");
  });
});

describe("replacing an existing vault", () => {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;

  it("refuses to overwrite without an explicit overwrite flag", async () => {
    const { saveVault, loadVault } = await import("./vault");
    store.clear();
    const first = await saveVault(VALID, "password-1");
    const other = generateMnemonic(english);
    await expect(saveVault(other, "password-2")).rejects.toThrow(first.address);
    expect(loadVault()?.address).toBe(first.address);

    const replaced = await saveVault(other, "password-2", { overwrite: true });
    expect(replaced.address).not.toBe(first.address);
    expect(loadVault()?.address).toBe(replaced.address);
  });

  it("saves at 600k iterations; a 310k vault still opens and is upgraded", async () => {
    const { saveVault, loadVault, unlockVault, PBKDF2_ITERATIONS, LEGACY_PBKDF2_ITERATIONS } =
      await import("./vault");
    store.clear();
    const fresh = await saveVault(VALID, "password-1");
    expect(fresh.iterations).toBe(PBKDF2_ITERATIONS);
    expect(PBKDF2_ITERATIONS).toBeGreaterThanOrEqual(600_000);

    // A vault as the old code wrote it: 310k, no `iterations` field.
    const enc = new TextEncoder();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const base = await crypto.subtle.importKey("raw", enc.encode("old-pass"), "PBKDF2", false, [
      "deriveKey",
    ]);
    const key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt, iterations: LEGACY_PBKDF2_ITERATIONS, hash: "SHA-256" },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt"],
    );
    const ct = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(VALID)),
    );
    const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
    store.set(
      "devstation-burner-vault-v1",
      JSON.stringify({
        version: 1,
        address: fresh.address,
        ciphertext: b64(ct),
        salt: b64(salt),
        iv: b64(iv),
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    const opened = await unlockVault("old-pass");
    expect(opened.account.address).toBe(fresh.address);
    expect(loadVault()?.iterations).toBe(PBKDF2_ITERATIONS);
    expect(loadVault()?.createdAt).toBe("2026-01-01T00:00:00.000Z");
    // And opens again after the upgrade, with the same password.
    expect((await unlockVault("old-pass")).account.address).toBe(fresh.address);
    await expect(unlockVault("wrong")).rejects.toThrow("Incorrect password");
  });

  it("refuses to save an invalid phrase", async () => {
    const { saveVault } = await import("./vault");
    store.clear();
    await expect(saveVault(VALID.replace(/about$/, "abandon"), "password-1")).rejects.toThrow(
      "checksum",
    );
  });
});
