import { afterEach, beforeEach, describe, expect, test } from "bun:test";

// A minimal localStorage, so the store reads a "browser" in each test.
let data: Record<string, string>;
beforeEach(() => {
  data = {};
  (globalThis as { window?: unknown }).window = globalThis;
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
});
afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

async function fresh() {
  const mod = await import(`./console-mode?${Math.random()}`);
  return mod.useConsoleMode as typeof import("./console-mode").useConsoleMode;
}

describe("console mode", () => {
  test("a first visit is guided, and stays guided after it creates a wallet", async () => {
    // wagmi writes its store on every first load: not a sign of a returning user.
    data["devstation-wagmi.store"] = "{}";
    let store = await fresh();
    store.getState().hydrate();
    expect(store.getState().mode).toBe("guided");
    data["devstation-network-pref"] = "1983";
    data["devstation-wagmi.recentConnectorId"] = '"devstation-burner"';
    store = await fresh();
    store.getState().hydrate();
    expect(store.getState().mode).toBe("guided");
  });

  test("someone who used DevStation here before keeps the full console", async () => {
    data["devstation-wagmi.recentConnectorId"] = '"metaMask"';
    const store = await fresh();
    store.getState().hydrate();
    expect(store.getState().mode).toBe("full");
  });

  test("an explicit choice is remembered", async () => {
    let store = await fresh();
    store.getState().setMode("full");
    store = await fresh();
    store.getState().hydrate();
    expect(store.getState().mode).toBe("full");
  });
});
