import { describe, expect, it, beforeEach } from "bun:test";
import vm from "node:vm";
import { PRODUCTION_REMIX_ORIGIN, isRemixHostRequest, remixIdeConfig } from "./config";
import {
  BRIDGE_EVENT,
  BRIDGE_READY,
  BRIDGE_REQUEST,
  BRIDGE_RESULT,
  DEVSTATION_WALLET_UUID,
  bridgeScript,
  qieVerifierSettings,
} from "./bridge-script";
import {
  patchRemixBundle,
  patchRemixPage,
  resetRemixPageCache,
  serveRemixHost,
} from "./host.server";
import { handleRemixRpc, toRpcError, type RemixRpcDeps } from "./rpc";
import {
  FOLLOW_FOR_MS,
  followRemixTx,
  kindOf,
  projectFromRemix,
  useRemixActivity,
  type RemixTx,
} from "./activity";
import { stringToHex } from "viem";

const CONSOLE = "https://console.devstation.online";

describe("remixIdeConfig", () => {
  it("uses ide.devstation.online, never an address that served the console", () => {
    const c = remixIdeConfig({}, "devstation.online")!;
    expect(c.origin).toBe(PRODUCTION_REMIX_ORIGIN);
    expect(c.host).toBe("ide.devstation.online");
    expect(c.host).not.toContain("netlify.app");
    expect(c.parents).toContain(CONSOLE);
  });

  it("has no Remix host without configuration", () => {
    expect(remixIdeConfig({}, "")).toBeNull();
  });

  it("takes REMIX_IDE_ORIGIN and REMIX_IDE_PARENTS", () => {
    const c = remixIdeConfig(
      {
        REMIX_IDE_ORIGIN: "http://localhost:8090/",
        REMIX_IDE_PARENTS: "http://127.0.0.1:8090, junk::",
      },
      "",
    )!;
    expect(c.origin).toBe("http://localhost:8090");
    expect(c.parents).toEqual(["http://127.0.0.1:8090"]);
  });

  it("never lists the Remix origin itself as a parent", () => {
    const c = remixIdeConfig(
      { REMIX_IDE_ORIGIN: "https://r.example", REMIX_IDE_PARENTS: "https://r.example" },
      "",
    );
    expect(c).toBeNull();
  });

  it("on a Vercel preview: Remix at the branch address, console at the deployment", () => {
    const c = remixIdeConfig(
      {
        VERCEL_ENV: "preview",
        VERCEL_BRANCH_URL: "app-git-x.vercel.app",
        VERCEL_URL: "app-abc.vercel.app",
      },
      "",
    )!;
    expect(c.origin).toBe("https://app-git-x.vercel.app");
    expect(c.parents).toContain("https://app-abc.vercel.app");
  });

  it("matches requests only when every host they name is the Remix host", () => {
    const c = remixIdeConfig({}, "devstation.online");
    const at = (host: string, fwd?: string) =>
      new Request("https://internal/", {
        headers: { host, ...(fwd ? { "x-forwarded-host": fwd } : {}) },
      });
    expect(isRemixHostRequest(at("ide.devstation.online"), c)).toBe(true);
    expect(isRemixHostRequest(at("IDE.devstation.online", "ide.devstation.online"), c)).toBe(true);
    expect(isRemixHostRequest(at("console.devstation.online"), c)).toBe(false);
    expect(isRemixHostRequest(at("ide.devstation.online"), null)).toBe(false);
    // A client-sent x-forwarded-host cannot turn a console request into a
    // Remix one (which the edge would then cache under the console's address).
    expect(isRemixHostRequest(at("console.devstation.online", "ide.devstation.online"), c)).toBe(
      false,
    );
    expect(isRemixHostRequest(at("ide.devstation.online", "console.devstation.online"), c)).toBe(
      false,
    );
  });
});

// --- the script inside Remix ------------------------------------------------

type Listener = (e: unknown) => void;
function fakeRemixWindow(opts: {
  ancestor?: string;
  referrer?: string;
  framed?: boolean;
  storage?: Record<string, string>;
}) {
  const listeners: Record<string, Listener[]> = {};
  const posted: Array<{ msg: unknown; target: string }> = [];
  const parentWin = {
    postMessage: (msg: unknown, target: string) => posted.push({ msg, target }),
  };
  const store = new Map<string, string>(Object.entries(opts.storage ?? {}));
  const win: Record<string, unknown> = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
    },
    location: { ancestorOrigins: opts.ancestor ? [opts.ancestor] : undefined },
    addEventListener: (t: string, fn: Listener) => (listeners[t] ||= []).push(fn),
    dispatchEvent: (e: { type: string }) => {
      for (const fn of listeners[e.type] || []) fn(e);
      return true;
    },
  };
  win.parent = opts.framed === false ? win : parentWin;
  const context = vm.createContext({
    window: win,
    document: { referrer: opts.referrer ?? "" },
    URL,
    JSON,
    Promise,
    Object,
    Error,
    setTimeout,
    clearTimeout,
    CustomEvent: class {
      constructor(
        public type: string,
        init: { detail: unknown },
      ) {
        (this as unknown as { detail: unknown }).detail = init.detail;
      }
    },
  });
  type Provider = {
    request(args: { method: string; params?: unknown }): Promise<unknown>;
    on(name: string, fn: (arg: unknown) => void): unknown;
  };
  const announced: Array<{ info: { uuid: string; name: string }; provider: Provider }> = [];
  (listeners["eip6963:announceProvider"] ||= []).push((e) =>
    announced.push((e as { detail: (typeof announced)[number] }).detail),
  );
  const deliver = (data: unknown, origin: string, source: unknown = parentWin) => {
    for (const fn of listeners.message || []) fn({ data, origin, source });
  };
  return { context, win, posted, announced, deliver, parentWin, listeners, store };
}

/** What the script asked the console (not its ready notices). */
function requestsOf(w: { posted: Array<{ msg: unknown; target: string }> }) {
  return w.posted.filter((p) => (p.msg as { type?: string }).type === BRIDGE_REQUEST);
}

describe("bridgeScript", () => {
  it("is safe to inline in a <script>", () => {
    const s = bridgeScript(["https://a.example/</script><script>alert(1)</script>"]);
    expect(s).not.toContain("</script>");
  });

  it("announces DevStation Wallet and relays requests to the console only", async () => {
    const w = fakeRemixWindow({ ancestor: CONSOLE });
    vm.runInContext(bridgeScript([CONSOLE]), w.context);
    expect(w.announced).toHaveLength(1);
    expect(w.announced[0].info.name).toBe("DevStation Wallet");
    expect(w.announced[0].info.uuid).toBe(DEVSTATION_WALLET_UUID);

    // Remix asks again later: announced again.
    (w.win.dispatchEvent as (e: unknown) => void)({ type: "eip6963:requestProvider" });
    expect(w.announced).toHaveLength(2);

    const provider = w.announced[0].provider;
    const answer = provider.request({ method: "eth_chainId" });
    const sent = requestsOf(w);
    expect(sent).toHaveLength(1);
    expect(sent[0].target).toBe(CONSOLE);
    const msg = sent[0].msg as { type: string; id: number; method: string; session: string };
    expect(msg.type).toBe(BRIDGE_REQUEST);
    expect(msg.method).toBe("eth_chainId");
    expect(msg.session).toMatch(/^[0-9a-f]{8,}$|^\d{8,}$/);
    const session = msg.session;

    // An answer from the wrong origin, or another window, is ignored.
    w.deliver({ type: BRIDGE_RESULT, session, id: msg.id, result: "0x1" }, "https://evil.example");
    w.deliver({ type: BRIDGE_RESULT, session, id: msg.id, result: "0x1" }, CONSOLE, {});
    // So is one for an earlier load of Remix (ids restart at 1 on reload).
    w.deliver({ type: BRIDGE_RESULT, session: "old", id: msg.id, result: "0x1" }, CONSOLE);
    w.deliver({ type: BRIDGE_RESULT, id: msg.id, result: "0x1" }, CONSOLE);
    w.deliver({ type: BRIDGE_RESULT, session, id: msg.id, result: "0x7bf" }, CONSOLE);
    expect(await answer).toBe("0x7bf");
  });

  it("turns a console error into a rejected request with its code", async () => {
    const w = fakeRemixWindow({ ancestor: CONSOLE });
    vm.runInContext(bridgeScript([CONSOLE]), w.context);
    const p = w.announced[0].provider.request({ method: "eth_sendTransaction", params: [{}] });
    const { id, session } = requestsOf(w)[0].msg as { id: number; session: string };
    w.deliver(
      { type: BRIDGE_RESULT, session, id, error: { code: 4001, message: "Rejected" } },
      CONSOLE,
    );
    await expect(p).rejects.toMatchObject({ code: 4001, message: "Rejected" });
  });

  it("passes on account and chain changes", () => {
    const w = fakeRemixWindow({ ancestor: CONSOLE });
    vm.runInContext(bridgeScript([CONSOLE]), w.context);
    const seen: unknown[] = [];
    w.announced[0].provider.on("chainChanged", (c: unknown) => seen.push(c));
    w.deliver({ type: BRIDGE_EVENT, name: "chainChanged", data: "0x7c6" }, CONSOLE);
    w.deliver({ type: BRIDGE_EVENT, name: "chainChanged", data: "0x1" }, "https://evil.example");
    expect(seen).toEqual(["0x7c6"]);
  });

  it("does nothing outside DevStation", () => {
    const top = fakeRemixWindow({ framed: false });
    vm.runInContext(bridgeScript([CONSOLE]), top.context);
    expect(top.announced).toHaveLength(0);

    const elsewhere = fakeRemixWindow({ ancestor: "https://evil.example" });
    vm.runInContext(bridgeScript([CONSOLE]), elsewhere.context);
    expect(elsewhere.announced).toHaveLength(0);
  });

  it("gives each load its own session id", () => {
    const a = fakeRemixWindow({ ancestor: CONSOLE });
    const b = fakeRemixWindow({ ancestor: CONSOLE });
    vm.runInContext(bridgeScript([CONSOLE]), a.context);
    vm.runInContext(bridgeScript([CONSOLE]), b.context);
    void a.announced[0].provider.request({ method: "eth_chainId" }).catch(() => {});
    void b.announced[0].provider.request({ method: "eth_chainId" }).catch(() => {});
    const sa = (requestsOf(a)[0].msg as { session: string }).session;
    const sb = (requestsOf(b)[0].msg as { session: string }).session;
    expect(sa).not.toBe(sb);
  });

  it("learns the console's origin from its first message when the page cannot say", async () => {
    // Firefox has no ancestorOrigins, and a referrer can be stripped.
    const w = fakeRemixWindow({});
    vm.runInContext(bridgeScript([CONSOLE, "https://devstation.online"]), w.context);
    expect(w.announced).toHaveLength(1);
    // Ready goes to each allowed origin; the browser delivers only the right one.
    const readyTargets = w.posted
      .filter((p) => (p.msg as { type: string }).type === BRIDGE_READY)
      .map((p) => p.target);
    expect(readyTargets.sort()).toEqual([CONSOLE, "https://devstation.online"].sort());
    const answer = w.announced[0].provider.request({ method: "eth_chainId" });
    expect(requestsOf(w)).toHaveLength(0); // held until the origin is known
    // A message from a disallowed origin, or another window, teaches nothing.
    w.deliver({ type: BRIDGE_EVENT, name: "hello" }, "https://evil.example");
    w.deliver({ type: BRIDGE_EVENT, name: "hello" }, CONSOLE, {});
    expect(requestsOf(w)).toHaveLength(0);
    w.deliver({ type: BRIDGE_EVENT, name: "hello" }, CONSOLE);
    const sent = requestsOf(w);
    expect(sent).toHaveLength(1);
    expect(sent[0].target).toBe(CONSOLE);
    const { id, session } = sent[0].msg as { id: number; session: string };
    w.deliver({ type: BRIDGE_RESULT, session, id, result: "0x7bf" }, CONSOLE);
    expect(await answer).toBe("0x7bf");
  });

  it("falls back to the referrer when ancestorOrigins is unavailable", () => {
    const w = fakeRemixWindow({ referrer: `${CONSOLE}/launchkit/remix` });
    vm.runInContext(bridgeScript([CONSOLE, "https://devstation.online"]), w.context);
    expect(w.announced).toHaveLength(1);
  });
});

// --- the Remix host ---------------------------------------------------------

const PAGE =
  '<!DOCTYPE html><html><head><base href="/"><title>Remix</title></head><body></body></html>';
const config = remixIdeConfig({}, "devstation.online")!;

function fakeFetch(map: Record<string, Response | (() => Response)>) {
  const calls: string[] = [];
  const fn = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(url);
    const r = map[url];
    if (!r) return new Response("missing", { status: 404 });
    return typeof r === "function" ? r() : r.clone();
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe("Remix host", () => {
  beforeEach(() => resetRemixPageCache());

  it("strips Netlify's rewrite prefix, so a Remix path is never a console file", async () => {
    const f = fakeFetch({
      "https://app.remix.live/assets/x.png": new Response("png"),
      "https://app.remix.live/": new Response(PAGE),
    });
    const asset = await serveRemixHost(
      new Request(`${config.origin}/__remix-host/assets/x.png`),
      config,
      f.fn,
    );
    expect(await asset.text()).toBe("png");
    const page = await serveRemixHost(new Request(`${config.origin}/__remix-host/`), config, f.fn);
    expect(await page.text()).toContain("DevStation Wallet");
    expect(f.calls).toEqual(["https://app.remix.live/assets/x.png", "https://app.remix.live/"]);
  });

  it("answers its health check itself, for the console's up check", async () => {
    const f = fakeFetch({});
    const res = await serveRemixHost(
      new Request(`${config.origin}/__remix-host/__devstation-remix-health`),
      config,
      f.fn,
    );
    expect(await res.text()).toBe("devstation-remix-host");
    expect(f.calls).toHaveLength(0);
  });

  it("fetches Remix's page once for a burst of visitors", async () => {
    let fetches = 0;
    const fn = (async () => {
      fetches++;
      await new Promise((r) => setTimeout(r, 10));
      return new Response(PAGE);
    }) as unknown as typeof fetch;
    const all = await Promise.all(
      Array.from({ length: 5 }, () => serveRemixHost(new Request(`${config.origin}/`), config, fn)),
    );
    expect(all.every((r) => r.status === 200)).toBe(true);
    expect(fetches).toBe(1);
  });

  it("keeps Remix's files in Netlify's shared durable cache", async () => {
    const f = fakeFetch({ "https://app.remix.live/main.0123456789abcdef.js": new Response("js") });
    const res = await serveRemixHost(
      new Request(`${config.origin}/main.0123456789abcdef.js`),
      config,
      f.fn,
    );
    expect(res.headers.get("netlify-cdn-cache-control")).toContain("durable");
  });

  it("adds the wallet script first in <head>", () => {
    const out = patchRemixPage(PAGE, [CONSOLE]);
    // Style (Remix's upsell pop-ups hidden) then the wallet script, first in <head>.
    expect(out.indexOf("<style>")).toBe(out.indexOf("<head>") + "<head>".length);
    expect(out.indexOf("<script>")).toBeLessThan(out.indexOf("<base"));
    expect(out).toContain(".nudge-modal-backdrop");
    expect(out).toContain("eip6963:announceProvider");
    expect(out).toContain('<base href="/">');
  });

  it("serves Remix's page with the script, framed by the console only", async () => {
    const f = fakeFetch({ "https://app.remix.live/": new Response(PAGE) });
    const res = await serveRemixHost(
      new Request(`${config.origin}/?nomobileredirect`),
      config,
      f.fn,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toBe(
      `frame-ancestors 'self' ${config.parents.join(" ")}`,
    );
    expect(res.headers.get("x-frame-options")).toBeNull();
    expect(await res.text()).toContain("DevStation Wallet");
  });

  it("passes Remix's files through, cached at the edge, without upstream cookies", async () => {
    const f = fakeFetch({
      "https://app.remix.live/main.496a25aa106f057c.js": new Response("js", {
        headers: {
          "content-type": "application/javascript",
          "set-cookie": "a=b",
          "content-encoding": "br",
        },
      }),
    });
    const res = await serveRemixHost(
      new Request(`${config.origin}/main.496a25aa106f057c.js`),
      config,
      f.fn,
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("js");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(res.headers.get("cdn-cache-control")).toContain("max-age=86400");
  });

  it("refuses anything but reads", async () => {
    const res = await serveRemixHost(
      new Request(`${config.origin}/`, { method: "POST", body: "x" }),
      config,
      fakeFetch({}).fn,
    );
    expect(res.status).toBe(405);
  });

  it("says so when Remix cannot be reached", async () => {
    const res = await serveRemixHost(new Request(`${config.origin}/`), config, fakeFetch({}).fn);
    expect(res.status).toBe(502);
  });
});

// --- the console's answers ----------------------------------------------------

const ADDR = "0x1111111111111111111111111111111111111111" as const;

function deps(over: Partial<RemixRpcDeps> & { connected?: boolean; chainId?: number } = {}) {
  const calls: Array<[string, unknown]> = [];
  let connected = over.connected ?? true;
  const d: RemixRpcDeps & { calls: typeof calls } = {
    calls,
    wallet: () =>
      connected
        ? {
            address: ADDR,
            chainId: over.chainId ?? 1983,
            request: async (m, p) => {
              calls.push([m, p]);
              return m === "eth_sendTransaction" ? "0xhash" : "0xread";
            },
          }
        : null,
    connect: async () => {
      connected = true;
      return true;
    },
    selectedChainId: () => 1990,
    switchChain: async (id) => {
      calls.push(["switch", id]);
    },
    read: async (c, m) => `${c}:${m}`,
    ...over,
  };
  return d;
}

describe("handleRemixRpc", () => {
  it("reports the wallet's chain and account", async () => {
    const d = deps();
    expect(await handleRemixRpc("eth_chainId", [], d)).toBe("0x7bf");
    expect(await handleRemixRpc("net_version", [], d)).toBe("1983");
    expect(await handleRemixRpc("eth_accounts", [], d)).toEqual([ADDR]);
  });

  it("with no wallet: DevStation's network, no accounts, reads from QIE's RPC", async () => {
    const d = deps({ connected: false });
    expect(await handleRemixRpc("eth_chainId", [], d)).toBe("0x7c6");
    expect(await handleRemixRpc("eth_accounts", [], d)).toEqual([]);
    expect(await handleRemixRpc("eth_blockNumber", [], d)).toBe("1990:eth_blockNumber");
  });

  it("asking to connect opens DevStation's connect screen", async () => {
    const d = deps({ connected: false });
    expect(await handleRemixRpc("eth_requestAccounts", [], d)).toEqual([ADDR]);
  });

  it("a declined connect is a 4001 to Remix", async () => {
    const d = deps({ connected: false, connect: async () => false });
    await expect(handleRemixRpc("eth_requestAccounts", [], d)).rejects.toMatchObject({
      code: 4001,
    });
  });

  it("signs through the wallet's own provider and reports what was sent", async () => {
    const sent: unknown[] = [];
    const d = deps({ sent: (i) => sent.push(i) });
    const tx = { from: ADDR, data: "0x6080" };
    expect(await handleRemixRpc("eth_sendTransaction", [tx], d)).toBe("0xhash");
    expect(d.calls).toEqual([["eth_sendTransaction", [tx]]]);
    expect(sent).toEqual([{ hash: "0xhash", chainId: 1983, tx }]);
  });

  it("refuses to sign as anyone but the DevStation wallet", async () => {
    const d = deps();
    await expect(
      handleRemixRpc(
        "eth_sendTransaction",
        [{ from: "0x2222222222222222222222222222222222222222" }],
        d,
      ),
    ).rejects.toMatchObject({ code: 4100 });
    await expect(
      handleRemixRpc("personal_sign", ["0x68", "0x2222222222222222222222222222222222222222"], d),
    ).rejects.toMatchObject({ code: 4100 });
    expect(d.calls).toEqual([]);
  });

  it("refuses to sign with no wallet, or off QIE", async () => {
    await expect(
      handleRemixRpc("eth_sendTransaction", [{}], deps({ connected: false })),
    ).rejects.toMatchObject({ code: 4100 });
    await expect(
      handleRemixRpc("eth_sendTransaction", [{ from: ADDR }], deps({ chainId: 1 })),
    ).rejects.toMatchObject({ code: 4902 });
  });

  it("switches only between QIE networks, and DevStation switches with it", async () => {
    const d = deps();
    expect(
      await handleRemixRpc("wallet_switchEthereumChain", [{ chainId: "0x7c6" }], d),
    ).toBeNull();
    expect(d.calls).toEqual([["switch", 1990]]);
    await expect(
      handleRemixRpc("wallet_switchEthereumChain", [{ chainId: "0x1" }], d),
    ).rejects.toMatchObject({ code: 4902 });
    await expect(
      handleRemixRpc("wallet_addEthereumChain", [{ chainId: "0xaa36a7" }], d),
    ).rejects.toMatchObject({ code: 4902 });
  });

  it("refuses methods it does not know", async () => {
    for (const m of [
      "eth_sign",
      "eth_signTransaction",
      "debug_traceTransaction",
      "eth_subscribe",
    ]) {
      await expect(handleRemixRpc(m, [], deps())).rejects.toMatchObject({ code: 4200 });
    }
  });

  it("maps errors for Remix", () => {
    expect(toRpcError(Object.assign(new Error("User rejected"), { code: 4001 }))).toEqual({
      code: 4001,
      message: "User rejected",
    });
    expect(toRpcError("boom").code).toBe(-32603);
  });
});

describe("Remix activity", () => {
  it("tells deploys, calls and transfers apart", () => {
    expect(kindOf({ data: "0x6080" })).toBe("deploy");
    expect(kindOf({ to: ADDR, data: "0xa9059cbb00" })).toBe("call");
    expect(kindOf({ to: ADDR, value: "0x1" })).toBe("transfer");
  });

  it("saves a deployment as a project of its deployer", () => {
    const p = projectFromRemix(
      {
        hash: "0xabc",
        chainId: 1983,
        kind: "deploy",
        from: ADDR.toUpperCase(),
        status: "success",
        sentAt: 5,
      },
      "0x3333333333333333333333333333333333333333",
    );
    expect(p).toMatchObject({
      id: "0xabc",
      address: "0x3333333333333333333333333333333333333333",
      chainId: 1983,
      deployer: ADDR.toLowerCase(),
      status: "DEPLOYED",
    });
  });
});

describe("funds check before approval", () => {
  const send = (over: Partial<RemixRpcDeps> & { balance: string }) => {
    const calls: string[] = [];
    const d = deps({
      wallet: () => ({
        address: ADDR,
        chainId: 1983,
        request: async (m) => {
          calls.push(m);
          if (m === "eth_getBalance") return over.balance;
          if (m === "eth_gasPrice") return "0x3b9aca00"; // 1 gwei
          return "0xhash";
        },
      }),
    });
    return { d, calls };
  };

  it("stops an unfundable send before the approval screen", async () => {
    const { d, calls } = send({ balance: "0x0" });
    await expect(
      handleRemixRpc("eth_sendTransaction", [{ from: ADDR, gas: "0x1e92b", data: "0x60" }], d),
    ).rejects.toMatchObject({
      code: -32000,
      message: expect.stringMatching(/^insufficient funds/),
    });
    expect(calls).not.toContain("eth_sendTransaction");
  });

  it("lets a funded send through to the wallet", async () => {
    const { d, calls } = send({ balance: "0xde0b6b3a7640000" }); // 1 QIE
    expect(await handleRemixRpc("eth_sendTransaction", [{ from: ADDR, gas: "0x1e92b" }], d)).toBe(
      "0xhash",
    );
    expect(calls).toContain("eth_sendTransaction");
  });

  it("reports the network's insufficient-funds refusal in wallet wording", () => {
    expect(
      toRpcError(
        new Error(
          "The total cost (gas * gas fee + value) of executing this transaction exceeds the balance of the account.",
        ),
      ),
    ).toEqual({ code: -32000, message: "insufficient funds for gas * price + value" });
  });
});

describe("QIE in Remix's chain list", () => {
  it("replaces chain 1983's wrong name and adds 1990", async () => {
    const w = fakeRemixWindow({ ancestor: CONSOLE });
    (w.win as Record<string, unknown>).fetch = async () =>
      new Response(
        JSON.stringify([
          { chainId: 1983, name: "Krown Mainnet" },
          { chainId: 1, name: "Ethereum" },
        ]),
      );
    (w.context as Record<string, unknown>).Response = Response;
    vm.runInContext(bridgeScript([CONSOLE]), w.context);
    const res = await (w.win.fetch as typeof fetch)("https://chainid.network/chains.json");
    const list = (await res.json()) as Array<{ chainId: number; name: string }>;
    const names = Object.fromEntries(list.map((c) => [c.chainId, c.name]));
    expect(names[1983]).toBe("QIE Testnet");
    expect(names[1990]).toBe("QIE Mainnet");
    expect(names[1]).toBe("Ethereum");
  });
});

describe("gas limit for QIE", () => {
  it("pads Remix's estimate: 4x, at least +300k, at most 30M", async () => {
    const { padGas } = await import("./rpc");
    expect(padGas("0x5dc0")).toBe("0x4f1a0"); // 24,000 -> 324,000
    expect(padGas("0x1e92b")).toBe("0x7a4ac"); // 125,227 -> 500,908
    expect(padGas("0x2faf080")).toBe("0x1c9c380"); // 50M -> 30M cap
    expect(padGas("nope")).toBe("nope");
  });

  it("returns the padded estimate to Remix", async () => {
    const d = deps({ connected: false, read: async () => "0x5dc0" });
    expect(await handleRemixRpc("eth_estimateGas", [{}], d)).toBe("0x4f1a0");
  });
});

describe("bridge handshake and failures", () => {
  it("tells the console it is ready, and again when asked", () => {
    const w = fakeRemixWindow({ ancestor: CONSOLE });
    vm.runInContext(bridgeScript([CONSOLE]), w.context);
    const ready = () => w.posted.filter((p) => (p.msg as { type: string }).type === BRIDGE_READY);
    expect(ready()).toHaveLength(1);
    expect(ready()[0].target).toBe(CONSOLE);
    w.deliver({ type: BRIDGE_EVENT, name: "hello" }, CONSOLE);
    expect(ready()).toHaveLength(2);
    w.deliver({ type: BRIDGE_EVENT, name: "hello" }, "https://evil.example");
    expect(ready()).toHaveLength(2);
  });

  it("fails a request the console never answers, as disconnected", async () => {
    const w = fakeRemixWindow({ ancestor: CONSOLE });
    const fast = bridgeScript([CONSOLE]).replace(/"readMs":\d+/, '"readMs":20');
    vm.runInContext(fast, w.context);
    await expect(
      w.announced[0].provider.request({ method: "eth_blockNumber" }),
    ).rejects.toMatchObject({
      code: 4900,
    });
  });

  it("points Remix's verifier at QIE's explorers, without overriding the person's settings", () => {
    const w = fakeRemixWindow({
      ancestor: CONSOLE,
      storage: {
        "contract-verification:settings": JSON.stringify({
          chains: { "1990": { verifiers: { Blockscout: { apiUrl: "https://mine.example" } } } },
        }),
      },
    });
    vm.runInContext(bridgeScript([CONSOLE]), w.context);
    const saved = JSON.parse(w.store.get("contract-verification:settings")!);
    expect(saved.chains["1983"].verifiers.Blockscout.apiUrl).toBe("https://testnet.qie.digital");
    expect(saved.chains["1983"].verifiers.Sourcify.apiUrl).toBe("");
    expect(saved.chains["1990"].verifiers.Blockscout.apiUrl).toBe("https://mine.example");
  });

  it("presets QIE explorers for both networks", () => {
    const v = qieVerifierSettings() as Record<
      string,
      { verifiers: { Blockscout: { apiUrl: string } } }
    >;
    expect(v["1983"].verifiers.Blockscout.apiUrl).toBe("https://testnet.qie.digital");
    expect(v["1990"].verifiers.Blockscout.apiUrl).toBe("https://mainnet.qie.digital");
  });
});

// --- audit fixes: S1 (Mainnet switch), S5 (DevStation sign-in), revert data,
// pending transactions ---------------------------------------------------------

describe("Remix and the wallet's network", () => {
  it("asks before Remix moves DevStation onto Mainnet, and stays put when declined", async () => {
    let asked = 0;
    const d = deps({
      confirmMainnet: async () => {
        asked++;
        return false;
      },
    });
    await expect(
      handleRemixRpc("wallet_switchEthereumChain", [{ chainId: "0x7c6" }], d),
    ).rejects.toMatchObject({ code: 4001 });
    expect(asked).toBe(1);
    expect(d.calls.some(([m]) => m === "switch")).toBe(false);
  });

  it("switches once the person agrees; Testnet needs no question", async () => {
    const yes = deps({ confirmMainnet: async () => true });
    await handleRemixRpc("wallet_switchEthereumChain", [{ chainId: "0x7c6" }], yes);
    expect(yes.calls).toContainEqual(["switch", 1990]);
    let asked = false;
    const down = deps({
      chainId: 1990,
      confirmMainnet: async () => {
        asked = true;
        return true;
      },
    });
    await handleRemixRpc("wallet_switchEthereumChain", [{ chainId: "0x7bf" }], down);
    expect(asked).toBe(false);
    expect(down.calls).toContainEqual(["switch", 1983]);
  });
});

describe("Remix cannot ask for DevStation's own signatures", () => {
  it("refuses DevStation's sign-in message, in text or hex", async () => {
    const text =
      "console.devstation.online wants you to sign in with your Ethereum account:\n" + ADDR;
    for (const msg of [text, stringToHex(text)]) {
      const d = deps();
      await expect(handleRemixRpc("personal_sign", [msg, ADDR], d)).rejects.toMatchObject({
        code: 4100,
      });
      expect(d.calls).toHaveLength(0);
    }
  });

  it("refuses typed data in DevStation's name, and passes ordinary messages on", async () => {
    const d = deps();
    await expect(
      handleRemixRpc(
        "eth_signTypedData_v4",
        [
          ADDR,
          JSON.stringify({
            types: { A: [] },
            primaryType: "A",
            domain: { name: "DevStation" },
            message: {},
          }),
        ],
        d,
      ),
    ).rejects.toMatchObject({ code: 4100 });
    expect(await handleRemixRpc("personal_sign", [stringToHex("hello remix"), ADDR], d)).toBe(
      "0xread",
    );
  });
});

describe("revert data reaches Remix", () => {
  it("passes revert data on from anywhere in the error's cause chain", () => {
    const data = "0x08c379a0" + "00".repeat(32);
    const err = Object.assign(new Error("execution reverted"), {
      code: 3,
      cause: { cause: { data } },
    });
    expect(toRpcError(err)).toMatchObject({ code: 3, data });
    expect(toRpcError(new Error("plain")).data).toBeUndefined();
  });
});

describe("following a Remix transaction", () => {
  const entry = (sentAt: number): RemixTx => ({
    hash: "0xfeed",
    chainId: 1983,
    kind: "call",
    from: ADDR,
    status: "pending",
    sentAt,
  });

  beforeEach(() => useRemixActivity.setState({ items: [], hydrated: true }));

  it("keeps checking after a timed-out wait, and settles when it is mined", async () => {
    const e = entry(0);
    useRemixActivity.getState().add(e);
    let calls = 0;
    let clock = 0;
    await followRemixTx(e, {
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      receipt: async () =>
        ++calls < 3
          ? null
          : { status: "success", gasUsed: 21000n, blockNumber: 5n, contractAddress: null },
    });
    expect(calls).toBe(3);
    expect(useRemixActivity.getState().items[0].status).toBe("success");
  });

  it("shows it as not found after the follow window, not pending for ever", async () => {
    const e = entry(0);
    useRemixActivity.getState().add(e);
    let clock = 0;
    await followRemixTx(e, {
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      receipt: async () => null,
    });
    expect(clock).toBeGreaterThanOrEqual(FOLLOW_FOR_MS);
    expect(useRemixActivity.getState().items[0].status).toBe("unknown");
  });
});

describe("console's check that the Remix host is up", () => {
  it("is up only when the host answers as DevStation's Remix host", async () => {
    const { remixHostUp } = await import("./config.functions");
    const ok = (async () => new Response("devstation-remix-host")) as unknown as typeof fetch;
    const other = (async () =>
      new Response("<html>someone else</html>")) as unknown as typeof fetch;
    const down = (async () => {
      throw new Error("ENOTFOUND");
    }) as unknown as typeof fetch;
    expect(await remixHostUp("https://a.example", ok)).toBe(true);
    expect(await remixHostUp("https://b.example", other)).toBe(false);
    expect(await remixHostUp("https://c.example", down)).toBe(false);
  });
});

describe("Remix as DevStation serves it", () => {
  it("treats DevStation's Remix host as Remix's own, so no 'has moved' banner", () => {
    const code =
      'x;if(window.location.protocol.indexOf("http")===0&&window.location.hostname!=="remix.ethereum.org"&&window.location.hostname!=="app.remix.live"&&window.location.hostname!=="localhost"){warn()}';
    const out = patchRemixBundle(code, "ide.devstation.online");
    expect(out).toContain('window.location.hostname!=="ide.devstation.online"');
    // Evaluate the condition as Remix would on DevStation's host.
    const cond = out.slice(out.indexOf("if(") + 3, out.indexOf("){warn"));
    const check = new Function("window", `return ${cond};`);
    expect(check({ location: { protocol: "https:", hostname: "ide.devstation.online" } })).toBe(
      false,
    );
    expect(check({ location: { protocol: "https:", hostname: "evil.example" } })).toBe(true);
    expect(patchRemixBundle("no check here", "ide.devstation.online")).toBe("no check here");
  });

  it("patches only Remix's main bundle when serving it", async () => {
    const bundle = 'a(window.location.hostname!=="app.remix.live")';
    const f = fakeFetch({
      "https://app.remix.live/main.0123456789abcdef.js": new Response(bundle, {
        headers: { "content-type": "application/javascript" },
      }),
      "https://app.remix.live/other.js": new Response(bundle),
    });
    const main = await serveRemixHost(
      new Request(`${config.origin}/main.0123456789abcdef.js`),
      config,
      f.fn,
    );
    expect(await main.text()).toContain(config.host);
    const other = await serveRemixHost(new Request(`${config.origin}/other.js`), config, f.fn);
    expect(await other.text()).toBe(bundle);
  });

  it("sends a direct visit to the Remix host to the console's Remix page", () => {
    const top = fakeRemixWindow({ framed: false });
    let went = "";
    (top.win as { location: unknown }).location = {
      origin: "https://ide.devstation.online",
      replace: (u: string) => (went = u),
    };
    vm.runInContext(bridgeScript([CONSOLE]), top.context);
    expect(went).toBe(`${CONSOLE}/launchkit/remix`);
    expect(top.announced).toHaveLength(0);
  });
});
