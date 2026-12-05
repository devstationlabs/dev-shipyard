import { afterAll, beforeEach, describe, expect, it, mock } from "bun:test";

const store: Record<string, string> = {};
// A browser for this file only: other test files rely on there being no
// window, and install their own localStorage, so this one is put back before
// every test.
const g = globalThis as { window?: unknown };
const hadWindow = "window" in g;
g.window = globalThis;
afterAll(() => {
  if (!hadWindow) delete g.window;
});
const fakeStorage = {
  getItem: (k: string) => store[k] ?? null,
  setItem: (k: string, v: string) => {
    store[k] = v;
  },
  removeItem: (k: string) => {
    delete store[k];
  },
};
const installStorage = () => {
  (globalThis as unknown as { localStorage: unknown }).localStorage = fakeStorage;
};
installStorage();

const toasts: string[] = [];
const say = (kind: string) => (msg: string) => {
  toasts.push(`${kind}: ${msg}`);
};
mock.module("sonner", () => ({
  toast: Object.assign(say("info"), {
    success: say("success"),
    error: say("error"),
    warning: say("warning"),
  }),
}));

const { followTx, useTransactions, watchTx, FOLLOW_FOR_MS, latestFrom } =
  await import("./tx-tracker");
const { storage } = await import("./storage");
type Tx = Parameters<typeof followTx>[0];

const HASH = `0x${"ab".repeat(32)}` as const;
const ADDR = `0x${"12".repeat(20)}`;

function tx(over: Partial<Tx> = {}): Tx {
  return {
    hash: HASH,
    chainId: 1990,
    kind: "deploy",
    title: "Deploy Token",
    origin: "editor",
    status: "pending",
    sentAt: 1_000,
    ...over,
  };
}

const receipt = (status: "success" | "reverted", contractAddress: string | null = ADDR) => ({
  status,
  contractAddress,
  gasUsed: 21_000n,
  blockNumber: 42n,
});

beforeEach(() => {
  installStorage();
  g.window = globalThis;
  for (const k of Object.keys(store)) delete store[k];
  toasts.length = 0;
  useTransactions.setState({ items: [], hydrated: true });
});

describe("tx tracker", () => {
  it("settles a deploy: DEPLOYED in Projects, saved status, a toast", async () => {
    const t = tx({
      record: {
        name: "Token",
        templateId: "custom",
        templateName: "Custom",
        constructorArgs: {},
        chainId: 1990,
      },
    });
    useTransactions.getState().add(t);
    await followTx(t, { receipt: async () => receipt("success"), now: () => 2_000 });

    const saved = useTransactions.getState().items[0];
    expect(saved.status).toBe("success");
    expect(saved.contractAddress).toBe(ADDR);
    expect(saved.blockNumber).toBe("42");

    const project = storage.loadProjects().find((p) => p.id === HASH);
    expect(project?.status).toBe("DEPLOYED");
    expect(project?.address).toBe(ADDR);
    expect(project?.name).toBe("Token");
    expect(toasts.some((m) => m.startsWith("success:") && m.includes(ADDR))).toBe(true);

    // What is kept across a refresh: the list, without the in-memory record.
    const stored = JSON.parse(store["devstation-transactions-v1"]) as Tx[];
    expect(stored[0].status).toBe("success");
    expect(stored[0].record).toBeUndefined();
    expect(latestFrom("editor", "deploy")?.hash).toBe(HASH);
  });

  it("marks a reverted constructor FAILED", async () => {
    const t = tx({
      record: {
        name: "Bad",
        templateId: "custom",
        templateName: "Custom",
        constructorArgs: {},
        chainId: 1990,
      },
    });
    useTransactions.getState().add(t);
    await followTx(t, { receipt: async () => receipt("success", null), now: () => 2_000 });
    expect(useTransactions.getState().items[0].status).toBe("failed");
    expect(storage.loadProjects().find((p) => p.id === HASH)?.status).toBe("FAILED");
    expect(toasts.some((m) => m.startsWith("error:"))).toBe(true);
  });

  it("keeps a record a page already wrote as DEPLOYED", async () => {
    storage.saveProjects([
      {
        id: HASH,
        txHash: HASH,
        name: "Mine",
        templateId: "custom",
        templateName: "Custom",
        constructorArgs: {},
        chainId: 1990,
        address: ADDR,
        blockNumber: 0,
        deployedAt: 1_000,
        status: "VERIFIED",
      },
    ]);
    const t = tx();
    useTransactions.getState().add(t);
    await followTx(t, { receipt: async () => receipt("success"), now: () => 2_000 });
    const p = storage.loadProjects().find((x) => x.id === HASH);
    expect(p?.status).toBe("VERIFIED");
    expect(p?.blockNumber).toBe(42);
  });

  it("raises no toast while a page shows the transaction", async () => {
    const t = tx({ kind: "send", title: "Send 1 QIE" });
    useTransactions.getState().add(t);
    const unwatch = watchTx(HASH.toUpperCase().replace("0X", "0x"));
    await followTx(t, { receipt: async () => receipt("success"), now: () => 2_000 });
    unwatch();
    expect(useTransactions.getState().items[0].status).toBe("success");
    expect(toasts).toEqual([]);
    expect(storage.loadProjects().length).toBe(0);
  });

  it("asks again after a failed wait, and gives up after the follow window", async () => {
    const t = tx({ kind: "send" });
    useTransactions.getState().add(t);
    let clock = 1_000;
    let asked = 0;
    await followTx(t, {
      receipt: async () => {
        asked++;
        return null;
      },
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });
    expect(asked).toBe(FOLLOW_FOR_MS / 60_000);
    expect(useTransactions.getState().items[0].status).toBe("unknown");
    expect(toasts.some((m) => m.startsWith("warning:"))).toBe(true);
  });

  it("follows a transaction only once at a time", async () => {
    const t = tx({ kind: "send" });
    useTransactions.getState().add(t);
    let asked = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const deps = {
      receipt: async () => {
        asked++;
        await gate;
        return receipt("success");
      },
      now: () => 2_000,
    };
    const a = followTx(t, deps);
    const b = followTx(t, deps);
    release();
    await Promise.all([a, b]);
    expect(asked).toBe(1);
  });
});
