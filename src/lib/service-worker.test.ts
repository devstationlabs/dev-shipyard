import { describe, expect, it } from "bun:test";

// public/sw.js run against a fake worker scope: what it caches and drops.

type Listener = (event: Record<string, unknown>) => void;

async function loadWorker(build: string, network: (url: string) => Response) {
  const listeners: Record<string, Listener> = {};
  const stores = new Map<string, Map<string, Response>>([
    ["devstation-v2-shell", new Map()],
    ["devstation-assets-old", new Map()],
  ]);
  const caches = {
    keys: async () => [...stores.keys()],
    delete: async (k: string) => stores.delete(k),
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
    let responded: Promise<Response> | null = null;
    listeners.fetch({
      request: { url, method: "GET", mode },
      respondWith: (p: Promise<Response>) => (responded = p),
    });
    return responded ? await responded : null;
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
    await w.request("https://console.devstation.online/assets/app-1.js");
    expect(w.stores.get("devstation-assets-b1")?.size ?? 0).toBe(0);
    status = 200;
    await w.request("https://console.devstation.online/assets/app-1.js");
    await new Promise((r) => setTimeout(r, 0));
    expect(w.stores.get("devstation-assets-b1")?.size).toBe(1);
  });

  it("activating drops every other build's cache", async () => {
    const w = await loadWorker("b2", ok);
    await w.request("https://console.devstation.online/assets/app-2.js");
    await w.activate();
    expect([...w.stores.keys()]).toEqual(["devstation-assets-b2"]);
  });
});
