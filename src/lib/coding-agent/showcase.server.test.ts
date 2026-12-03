import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { docStore } from "@/lib/records/doc-store.server";
import {
  appsOf,
  publishedCounts,
  refreshApps,
  showcaseApps,
  upsertApp,
  type PublishedApp,
} from "@/lib/records/apps.server";
import { showcaseIdentity } from "./showcase.server";

// Coding Agent apps on the showcase: recorded under the wallet the same
// DevStation account has linked, or the account itself; kept by the records'
// clean-up while the agent's hosting still has the site.

const ACCOUNT = "0x00000000000000000000000000000000000000a1";
const WALLET = "0x00000000000000000000000000000000000000b2";
const ENV = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "DEVSTATION_RECORDS_DIR"];
const saved: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
let dir = "";
/** Agent site names that exist, and whether the database answers at all. */
let agentSites = new Set<string>();
let dbDown = false;

beforeAll(async () => {
  for (const k of ENV) saved[k] = process.env[k];
  dir = await mkdtemp(join(tmpdir(), "agent-showcase-"));
  process.env.DEVSTATION_RECORDS_DIR = dir;
  process.env.SUPABASE_URL = "https://db.test";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const m = url.match(/^https:\/\/db\.test\/rest\/v1\/sites\?slug=eq\.([a-z0-9-]+)/);
    if (m) {
      if (dbDown) return new Response("down", { status: 500 });
      return Response.json(agentSites.has(m[1]) ? [{ owner: ACCOUNT }] : []);
    }
    return realFetch(input as RequestInfo);
  }) as typeof fetch;
});

afterAll(async () => {
  globalThis.fetch = realFetch;
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  await rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  agentSites = new Set();
  dbDown = false;
  const store = (await docStore("records"))!;
  await store.set("apps/index", { apps: [] });
  refreshApps();
});

const record = (over: Partial<PublishedApp>): PublishedApp => ({
  siteId: "site-todo",
  url: "https://todo.devstation.online",
  name: "Todo",
  owner: ACCOUNT,
  publishedAt: 1,
  updatedAt: 1,
  hosted: "devstation",
  showcase: true,
  via: "agent",
  ...over,
});

describe("who an agent app is recorded under", () => {
  it("the wallet linked to the same email", async () => {
    const who = await showcaseIdentity(ACCOUNT, "a@b.co", async () => ({
      name: "Ada",
      wallet: { address: WALLET.toUpperCase().replace("0X", "0x") },
    }));
    expect(who).toEqual({ owner: WALLET, account: false, owners: [WALLET, ACCOUNT] });
  });

  it("the account, with its name, when no wallet is linked", async () => {
    const who = await showcaseIdentity(ACCOUNT, "a@b.co", async () => ({ name: " Ada " }));
    expect(who).toEqual({ owner: ACCOUNT, account: true, builder: "Ada", owners: [ACCOUNT] });
  });

  it("the account when there is no email or no such user", async () => {
    expect((await showcaseIdentity(ACCOUNT, null, async () => null)).owner).toBe(ACCOUNT);
    expect((await showcaseIdentity(ACCOUNT, "x@y.z", async () => null)).owner).toBe(ACCOUNT);
  });
});

describe("agent records", () => {
  it("a wallet linked later takes over the account's record, keeping its showcase choice", () => {
    const doc = { apps: [record({ account: true, builder: "Ada", showcase: true })] };
    const next = upsertApp(
      doc,
      {
        siteId: "site-todo",
        url: "https://todo.devstation.online",
        name: "Todo 2",
        owner: WALLET,
        hosted: "devstation",
        via: "agent",
        formerOwners: [ACCOUNT],
      },
      5,
    );
    expect(next.apps).toHaveLength(1);
    expect(next.apps[0]).toMatchObject({ owner: WALLET, name: "Todo 2", showcase: true });
    expect(next.apps[0].account).toBeUndefined();
    expect(next.apps[0].builder).toBeUndefined();
  });

  it("someone else cannot take a record over", () => {
    const doc = { apps: [record({})] };
    const next = upsertApp(
      doc,
      {
        siteId: "site-todo",
        url: "https://todo.devstation.online",
        name: "Mine now",
        owner: WALLET,
        hosted: "devstation",
      },
      5,
    );
    expect(next.apps[0]).toMatchObject({ owner: ACCOUNT, name: "Todo" });
  });

  it("are shown with the builder's name, and not counted on the wallet leaderboard", async () => {
    agentSites = new Set(["todo", "chat"]);
    const store = (await docStore("records"))!;
    await store.set("apps/index", {
      apps: [
        record({ account: true, builder: "Ada" }),
        record({ siteId: "site-chat", url: "https://chat.devstation.online", owner: WALLET }),
      ],
    });
    refreshApps();
    const shown = (await showcaseApps())!;
    expect(shown.find((a) => a.siteId === "site-todo")).toMatchObject({
      builder: "Ada",
      via: "agent",
    });
    expect(shown.find((a) => a.siteId === "site-chat")?.builder).toBeUndefined();
    const counts = (await publishedCounts())!;
    expect(counts[ACCOUNT]).toBeUndefined();
    expect(counts[WALLET]).toBe(1);
  });

  it("are kept while the agent's hosting has the site, or cannot be asked", async () => {
    agentSites = new Set(["todo"]);
    const store = (await docStore("records"))!;
    await store.set("apps/index", {
      apps: [
        record({}),
        record({ siteId: "site-gone", url: "https://gone.devstation.online" }),
      ],
    });
    refreshApps();
    expect((await appsOf(ACCOUNT))!.map((a) => a.siteId)).toEqual(["site-todo"]);

    dbDown = true;
    await store.set("apps/index", { apps: [record({})] });
    refreshApps();
    expect((await appsOf(ACCOUNT))!.map((a) => a.siteId)).toEqual(["site-todo"]);
  });
});
