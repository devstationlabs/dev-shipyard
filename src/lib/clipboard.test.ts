import { afterEach, describe, expect, it } from "bun:test";
import { copyText } from "@/lib/clipboard";

// A copy button may only say "Copied" when the text is on the clipboard.

const nav = globalThis.navigator as unknown as { clipboard?: unknown };
const original = nav.clipboard;
afterEach(() => {
  Object.defineProperty(nav, "clipboard", { value: original, configurable: true });
});

function clipboard(writeText: (v: string) => Promise<void>) {
  Object.defineProperty(nav, "clipboard", {
    value: { writeText, readText: async () => "" },
    configurable: true,
  });
}

describe("copying", () => {
  it("is true only once the browser has taken the text", async () => {
    const written: string[] = [];
    clipboard(async (v) => {
      written.push(v);
    });
    const errors: string[] = [];
    expect(await copyText("0xabc", { onError: (m) => errors.push(m) })).toBe(true);
    expect(written).toEqual(["0xabc"]);
    expect(errors).toEqual([]);
  });

  it("says so when the browser refuses, instead of claiming it worked", async () => {
    clipboard(async () => {
      throw new DOMException("Document is not focused.", "NotAllowedError");
    });
    const errors: string[] = [];
    expect(await copyText("0xabc", { onError: (m) => errors.push(m) })).toBe(false);
    expect(errors[0]).toContain("copy it by hand");
  });

  it("tells someone copying a seed phrase to write it down instead", async () => {
    clipboard(async () => {
      throw new Error("denied");
    });
    const errors: string[] = [];
    expect(
      await copyText("word ".repeat(12), { sensitive: true, onError: (m) => errors.push(m) }),
    ).toBe(false);
    expect(errors[0]).toContain("Write it down");
  });

  it("fails cleanly where there is no clipboard at all (plain HTTP)", async () => {
    Object.defineProperty(nav, "clipboard", { value: undefined, configurable: true });
    const errors: string[] = [];
    expect(await copyText("x", { onError: (m) => errors.push(m) })).toBe(false);
    expect(errors).toHaveLength(1);
  });
});
