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
import { patchRemixPage, resetRemixPageCache, serveRemixHost } from "./host.server";
import { handleRemixRpc, toRpcError, type RemixRpcDeps } from "./rpc";
import { kindOf, projectFromRemix } from "./activity";

const CONSOLE = "https://console.devstation.online";

describe("remixIdeConfig", () => {
  it("uses the netlify.app address on the production site", () => {
    const c = remixIdeConfig({}, "devstation.online")!;
    expect(c.origin).toBe(PRODUCTION_REMIX_ORIGIN);
    expect(c.host).toBe("devstation-labs-app.netlify.app");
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

  it("matches requests by their forwarded host", () => {
    const c = remixIdeConfig({}, "devstation.online");
    const at = (host: string, fwd?: string) =>
      new Request("https://internal/", {
        headers: { host, ...(fwd ? { "x-forwarded-host": fwd } : {}) },
      });
    expect(isRemixHostRequest(at("devstation-labs-app.netlify.app"), c)).toBe(true);
    expect(isRemixHostRequest(at("x", "DEVSTATION-LABS-APP.netlify.app"), c)).toBe(true);
    expect(isRemixHostRequest(at("console.devstation.online"), c)).toBe(false);
    expect(isRemixHostRequest(at("devstation-labs-app.netlify.app"), null)).toBe(false);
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
    const msg = sent[0].msg as { type: string; id: number; method: string };
    expect(msg.type).toBe(BRIDGE_REQUEST);
    expect(msg.method).toBe("eth_chainId");

    // An answer from the wrong origin, or another window, is ignored.
    w.deliver({ type: BRIDGE_RESULT, id: msg.id, result: "0x1" }, "https://evil.example");
    w.deliver({ type: BRIDGE_RESULT, id: msg.id, result: "0x1" }, CONSOLE, {});
    w.deliver({ type: BRIDGE_RESULT, id: msg.id, result: "0x7bf" }, CONSOLE);
    expect(await answer).toBe("0x7bf");
  });

  it("turns a console error into a rejected request with its code", async () => {
    const w = fakeRemixWindow({ ancestor: CONSOLE });
    vm.runInContext(bridgeScript([CONSOLE]), w.context);
    const p = w.announced[0].provider.request({ method: "eth_sendTransaction", params: [{}] });
    const { id } = requestsOf(w)[0].msg as { id: number };
    w.deliver({ type: BRIDGE_RESULT, id, error: { code: 4001, message: "Rejected" } }, CONSOLE);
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

  it("adds the wallet script first in <head>", () => {
    const out = patchRemixPage(PAGE, [CONSOLE]);
    expect(out.indexOf("<script>")).toBe(out.indexOf("<head>") + "<head>".length);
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
