import { describe, expect, it } from "bun:test";
import { DRAFT_PREFIX, clearDraft, readDraft, writeDraft } from "./useDraft";

function memory() {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe("form drafts", () => {
  it("round-trips a draft under the versioned prefix", () => {
    const s = memory();
    writeDraft(s, "sell", { name: "Token", step: 2 }, { name: "", step: 0 });
    expect(s.m.has(`${DRAFT_PREFIX}sell`)).toBe(true);
    expect(readDraft(s, "sell", { name: "", step: 0 })).toEqual({ name: "Token", step: 2 });
  });

  it("removes the draft when the value is back to the initial one", () => {
    // Opening a form and leaving it untouched should leave nothing behind.
    const s = memory();
    writeDraft(s, "k", "hello", "");
    writeDraft(s, "k", "", "");
    expect(s.m.size).toBe(0);
  });

  it("lays an object draft over the initial value, so new fields get defaults", () => {
    const s = memory();
    s.setItem(`${DRAFT_PREFIX}k`, JSON.stringify({ name: "x" }));
    expect(readDraft(s, "k", { name: "", price: "0" })).toEqual({ name: "x", price: "0" });
  });

  it("ignores missing, broken or mismatched drafts", () => {
    const s = memory();
    expect(readDraft(s, "none", "a")).toBeUndefined();
    s.setItem(`${DRAFT_PREFIX}bad`, "{not json");
    expect(readDraft(s, "bad", { a: 1 })).toBeUndefined();
    s.setItem(`${DRAFT_PREFIX}str`, JSON.stringify("text"));
    expect(readDraft(s, "str", { a: 1 })).toBeUndefined();
    s.setItem(`${DRAFT_PREFIX}arr`, JSON.stringify([1]));
    expect(readDraft(s, "arr", { a: 1 })).toBeUndefined();
    s.setItem(`${DRAFT_PREFIX}num`, JSON.stringify(5));
    expect(readDraft(s, "num", "a")).toBeUndefined();
    s.setItem(`${DRAFT_PREFIX}null`, "null");
    expect(readDraft(s, "null", "a")).toBeUndefined();
  });

  it("keeps array and string drafts", () => {
    const s = memory();
    writeDraft(s, "list", ["a", "b"], []);
    expect(readDraft(s, "list", [] as string[])).toEqual(["a", "b"]);
    writeDraft(s, "text", "hi", "");
    expect(readDraft(s, "text", "")).toBe("hi");
  });

  it("swallows a full storage", () => {
    const s = {
      ...memory(),
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(() => writeDraft(s, "k", "big", "")).not.toThrow();
    expect(readDraft(s, "k", "")).toBeUndefined();
  });

  it("does nothing without storage (server render)", () => {
    expect(readDraft(null, "k", "a")).toBeUndefined();
    expect(() => writeDraft(null, "k", "a", "")).not.toThrow();
    expect(() => clearDraft(null, "k")).not.toThrow();
  });

  it("clears a stored draft", () => {
    const s = memory();
    writeDraft(s, "k", "x", "");
    clearDraft(s, "k");
    expect(readDraft(s, "k", "")).toBeUndefined();
  });
});
