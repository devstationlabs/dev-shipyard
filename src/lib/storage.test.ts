import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { storage, type StoredProject } from "./storage";

// A localStorage with a size quota, like a browser's (~5 MB there).
class QuotaStorage {
  map = new Map<string, string>();
  constructor(public quota = Infinity) {}
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    let used = 0;
    for (const [key, value] of this.map) if (key !== k) used += key.length + value.length;
    if (used + k.length + v.length > this.quota) throw new Error("QuotaExceededError");
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

const g = globalThis as unknown as { window?: unknown; localStorage?: QuotaStorage };
const saved = {
  hadWindow: "window" in g,
  window: g.window,
  hadStorage: "localStorage" in g,
  localStorage: g.localStorage,
};
let ls: QuotaStorage;

beforeEach(() => {
  ls = new QuotaStorage();
  g.window = {};
  g.localStorage = ls;
});
// Put back exactly what was there: a `window` left defined as undefined
// still reads as present to `"window" in globalThis` in later test files.
afterAll(() => {
  if (saved.hadWindow) g.window = saved.window;
  else delete g.window;
  if (saved.hadStorage) g.localStorage = saved.localStorage;
  else delete g.localStorage;
});

const project = (id: string, big = 0): StoredProject => ({
  id,
  name: `P ${id}`,
  templateId: "custom",
  templateName: "Custom Solidity",
  address: "0x" + "1".repeat(40),
  txHash: id,
  blockNumber: 0,
  deployedAt: 1,
  status: "DEPLOYED",
  constructorArgs: {},
  abi: [{ type: "function", name: "x" }],
  standardJsonInput: JSON.stringify({ language: "Solidity", pad: "x".repeat(big) }, null, 2),
});

describe("project storage", () => {
  it("keeps the bulky fields out of the list and returns them on load", () => {
    expect(storage.saveProjects([project("a")])).toBe(true);
    const list = JSON.parse(ls.getItem("devstation-projects-v1")!);
    expect(list[0].abi).toBeUndefined();
    expect(list[0].standardJsonInput).toBeUndefined();
    expect(list[0].hasBlob).toBe(true);
    const [loaded] = storage.loadProjects();
    expect(loaded.abi).toEqual([{ type: "function", name: "x" }]);
    // Stored without the pretty-printing whitespace.
    expect(loaded.standardJsonInput).toBe(JSON.stringify({ language: "Solidity", pad: "" }));
  });

  it("loads an old list with the fields inline, and moves them out on save", () => {
    ls.setItem("devstation-projects-v1", JSON.stringify([project("old")]));
    const [legacy] = storage.loadProjects();
    expect(legacy.abi).toBeDefined();
    storage.saveProjects(storage.loadProjects());
    expect(JSON.parse(ls.getItem("devstation-projects-v1")!)[0].abi).toBeUndefined();
    expect(storage.loadProjects()[0].abi).toBeDefined();
  });

  it("when space runs out, older projects lose their bulky data but stay listed", () => {
    ls.quota = 60_000;
    const many = Array.from({ length: 14 }, (_, i) => project(`p${i}`, 4_000)); // newest first
    expect(storage.saveProjects(many)).toBe(true);
    const loaded = storage.loadProjects();
    expect(loaded.map((p) => p.id)).toEqual(many.map((p) => p.id));
    // The newest keep what they need to verify again; the oldest do not.
    expect(loaded[0].standardJsonInput).toBeDefined();
    expect(loaded[13].standardJsonInput).toBeUndefined();
  });

  it("forgets the bulky data of a project removed from the list", () => {
    storage.saveProjects([project("a"), project("b")]);
    storage.saveProjects([project("a")]);
    expect(ls.getItem("devstation-project-blob-v1:b")).toBeNull();
    storage.clearProjects();
    expect(ls.getItem("devstation-project-blob-v1:a")).toBeNull();
    expect(storage.loadProjects()).toEqual([]);
  });
});
