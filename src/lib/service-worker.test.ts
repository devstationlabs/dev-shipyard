import { describe, expect, it } from "bun:test";
import { installChunkReload, isChunkLoadError } from "./chunk-reload";

// public/sw.js run against a fake worker scope: what it caches and drops.

type Listener = (event: Record<string, unknown>) => void;

async function loadWorker(
  build: string,
  network: (url: string) => Response,
  start: string[] = ["devstation-v2-shell", "devstation-assets-old"],
) {
  const listeners: Record<string, Listener> = {};
  // A Map keeps insertion order, as the Cache API keeps creation order.
  const stores = new Map<string, Map<string, Response>>(start.map((k) => [k, new Map()]));
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async (k: string) => stores.delete(k),
    match: async (req: Request) => {
      for (const m of stores.values()) {
        const hit = m.get(req.url);
        if (hit) return hit.clone();
      }
      return undefined;
    },
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name)!;
      return {
        match: async (req: Request) => m.get(req.url)?.clone(),
        put: async (req: Request, res: Response) => void m.set(req.url, res),
      };
    },
  };
  const self = {
    location: {
      href: `https://console.devstation.online/sw.js?v=${build}`,
      origin: "https://console.devstation.online",
    },
    addEventListener: (type: string, fn: Listener) => (listeners[type] = fn),
    skipWaiting: () => undefined,
    clients: { claim: async () => undefined },
  };
  const fetched: string[] = [];
  const fetchFn = async (req: Request) => {
    fetched.push(req.url);
    return network(req.url);
  };
  const src = await Bun.file(new URL("../../public/sw.js", import.meta.url)).text();
  new Function("self", "caches", "fetch", src)(self, caches, fetchFn);

  async function request(url: string, mode = "cors") {
    let responded = null as Promise<Response> | null;
    listeners.fetch({
      request: { url, method: "GET", mode },
      respondWith: (p: Promise<Response>) => (responded = p),
    });
    const res: Response | null = responded ? await responded : null;
    await new Promise((r) => setTimeout(r, 0));
    return res;
  }
  async function activate() {
    let done: Promise<unknown> = Promise.resolve();
    listeners.activate({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  }
  return { request, activate, stores, fetched };
}

const ok = () => new Response("x", { status: 200 });

describe("service worker", () => {
  it("leaves pages, the API and other origins to the network", async () => {
    const w = await loadWorker("b1", ok);
    expect(await w.request("https://console.devstation.online/overview", "navigate")).toBeNull();
    expect(await w.request("https://console.devstation.online/api/status")).toBeNull();
    expect(await w.request("https://rpc1mainnet.qie.digital/")).toBeNull();
    expect(await w.request("https://console.devstation.online/favicon.svg")).toBeNull();
  });

  it("caches hashed assets per build, and only successful responses", async () => {
    let status = 500;
    const w = await loadWorker("b1", () => new Response("x", { status }));
    await w.request("https://console.devstation.online/_ds/app-1.js");
    expect(w.stores.get("devstation-assets-b1")?.size ?? 0).toBe(0);
    status = 200;
    await w.request("https://console.devstation.online/_ds/app-1.js");
    expect(w.stores.get("devstation-assets-b1")?.size).toBe(1);
  });

  it("activating keeps this build and the one before it, and drops the rest", async () => {
    const w = await loadWorker("b3", ok, [
      "devstation-v2-shell",
      "devstation-assets-b1",
      "devstation-assets-b2",
    ]);
    await w.request("https://console.devstation.online/_ds/app-3.js");
    await w.activate();
    expect([...w.stores.keys()]).toEqual(["devstation-assets-b2", "devstation-assets-b3"]);
  });

  it("a tab still on the previous build gets its chunks from the kept cache", async () => {
    const w = await loadWorker("b2", () => new Response("gone", { status: 404 }), []);
    // The previous build's worker cached its chunk.
    w.stores.set(
      "devstation-assets-b1",
      new Map([["https://console.devstation.online/_ds/old-chunk.js", new Response("old code")]]),
    );
    await w.activate();
    const res = await w.request("https://console.devstation.online/_ds/old-chunk.js");
    expect(await res!.text()).toBe("old code");
    expect(w.fetched).toEqual([]);
  });
});

describe("a chunk from a build that is gone", () => {
  function fakeWindow() {
    const listeners: Record<string, (e: Event) => void> = {};
    const storage = new Map<string, string>();
    let reloads = 0;
    const win = {
      addEventListener: (t: string, fn: (e: Event) => void) => (listeners[t] = fn),
      removeEventListener: (t: string) => delete listeners[t],
      sessionStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => void storage.set(k, v),
      },
      location: { reload: () => void reloads++ },
    };
    const fire = (type: string, extra: Record<string, unknown> = {}) => {
      let prevented = false;
      listeners[type]?.({ ...extra, preventDefault: () => (prevented = true) } as never);
      return prevented;
    };
    return { win, fire, reloads: () => reloads, listeners };
  }

  it("recognises the browsers' chunk-load errors, and nothing else", () => {
    for (const m of [
      "Failed to fetch dynamically imported module: https://x/_ds/a.js",
      "Importing a module script failed.",
      "error loading dynamically imported module",
    ])
      expect(isChunkLoadError(new TypeError(m))).toBe(true);
    expect(isChunkLoadError(new Error("Network request failed"))).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });

  it("reloads once on a preload error or a failed dynamic import, never in a loop", () => {
    const w = fakeWindow();
    const stop = installChunkReload(w.win as never, () => 1_000);
    expect(w.fire("vite:preloadError")).toBe(true);
    expect(w.reloads()).toBe(1);
    // The reloaded page fails the same way at once: no second reload.
    expect(
      w.fire("unhandledrejection", {
        reason: new TypeError("Failed to fetch dynamically imported module: /_ds/x.js"),
      }),
    ).toBe(false);
    expect(w.reloads()).toBe(1);
    // Other rejections are none of its business.
    expect(w.fire("unhandledrejection", { reason: new Error("boom") })).toBe(false);
    stop();
    expect(Object.keys(w.listeners)).toEqual([]);
  });

  it("a later deploy, minutes on, may reload again", () => {
    const w = fakeWindow();
    let now = 1_000;
    installChunkReload(w.win as never, () => now);
    w.fire("vite:preloadError");
    now += 10 * 60_000;
    w.fire("vite:preloadError");
    expect(w.reloads()).toBe(2);
  });
});
