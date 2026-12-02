import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diskDocStore, UNCHANGED } from "./doc-store.server";
import {
  applyRefund,
  applyUse,
  capsFor,
  DEFAULT_CAPS,
  FAIL_CLOSED,
  hashIp,
  shardCaps,
  shardOf,
  SHARDS,
  takeQuota,
  usageToday,
} from "./usage.server";
import { applyShowcase, isHostedRecord, removeApp, upsertApp } from "./apps.server";
import { addCount, markSeen, mergeCounts } from "./activity.server";
import { assessStatus, hostingReady, type StatusInput } from "./status.server";
import { resetAddressCheck } from "@/lib/publish/app-host.server";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "records-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("doc store", () => {
  it("serialises concurrent updates to one document", async () => {
    const store = diskDocStore(dir);
    await Promise.all(
      Array.from({ length: 50 }, () =>
        store.update<{ n: number }>("counter/a", (d) => ({ n: (d?.n ?? 0) + 1 })),
      ),
    );
    expect((await store.get<{ n: number }>("counter/a"))?.n).toBe(50);
  });

  it("refuses keys that leave its folder", async () => {
    const store = diskDocStore(dir);
    await expect(store.update("../x", () => 1)).rejects.toThrow();
    expect(await store.get("missing/doc")).toBeNull();
  });

  it("sets, lists by prefix and deletes", async () => {
    const store = diskDocStore(dir);
    await Promise.all([
      store.set("files/a/1", { body: "one" }),
      store.set("files/a/2", { body: "two" }),
      store.set("files/b/1", { body: "other" }),
    ]);
    expect((await store.list("files/a/")).sort()).toEqual(["files/a/1", "files/a/2"]);
    expect(await store.list("nothing/here/")).toEqual([]);
    await store.delete("files/a/1");
    // Deleting what is already gone is not an error.
    await store.delete("files/a/1");
    expect(await store.get("files/a/1")).toBeNull();
    expect(await store.list("files/")).toHaveLength(2);
  });
});

describe("daily usage", () => {
  const caps = { global: 3, perWallet: 2, perIp: 2 };

  it("counts, then refuses at each cap", () => {
    let doc = null;
    const a = { wallet: "0xAAA", ip: "1.1.1.1" };
    let r = applyUse(doc, caps, a);
    expect(r.refused).toBeNull();
    r = applyUse(r.doc, caps, a);
    expect(r.refused).toBeNull();
    // Third use by the same wallet: its cap.
    const third = applyUse(r.doc, caps, a);
    expect(third.refused).toBe("wallet");
    // Another wallet behind the same address: the address cap.
    expect(applyUse(r.doc, caps, { wallet: "0xBBB", ip: "1.1.1.1" }).refused).toBe("ip");
    // Someone else entirely: one more fits, then the global cap.
    const fourth = applyUse(r.doc, caps, { wallet: "0xCCC", ip: "2.2.2.2" });
    expect(fourth.refused).toBeNull();
    expect(applyUse(fourth.doc, caps, { wallet: "0xDDD", ip: "3.3.3.3" }).refused).toBe("global");
    doc = fourth.doc;
    // Wallets are case-insensitive.
    expect(Object.keys(doc.wallet)).toEqual(["0xaaa", "0xccc"]);
    expect(third.doc.refused?.wallet).toBe(1);
  });

  it("keeps addresses only as a short hash", async () => {
    const h = await hashIp("1.1.1.1");
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(h).not.toContain("1.1.1.1");
    expect(await hashIp("1.1.1.1")).toBe(h);
  });

  it("gives a use back when the upstream failed", () => {
    const r = applyUse(null, caps, { wallet: "0xAAA", ip: "1.1.1.1" });
    const back = applyRefund(r.doc, { wallet: "0xAAA", ip: "1.1.1.1" });
    expect(back.total).toBe(0);
    expect(back.wallet["0xaaa"]).toBe(0);
  });

  it("caps can be changed through the environment", () => {
    expect(capsFor("ai", {})).toEqual(DEFAULT_CAPS.ai);
    expect(capsFor("ai", { USAGE_CAP_AI_GLOBAL: "10", USAGE_CAP_AI_WALLET: "x" })).toEqual({
      ...DEFAULT_CAPS.ai,
      global: 10,
    });
  });
});

describe("shared quotas under load", () => {
  it("value-moving services and email fail closed and keep one exact counter", () => {
    expect([...FAIL_CLOSED].sort()).toEqual(["drip", "mail", "qiefaucet", "sponsor"]);
    for (const s of FAIL_CLOSED) expect(SHARDS[s]).toBe(1);
  });

  it("a wallet always counts in the same shard; the global cap is split", () => {
    const who = { wallet: "0xAbC", ip: "h1" };
    expect(shardOf("ai", who)).toBe(shardOf("ai", { wallet: "0xabc", ip: "h2" }));
    expect(shardOf("drip", who)).toBe(0);
    expect(shardCaps("ai", { global: 4000, perWallet: 150, perIp: 300 }).global).toBe(1000);
    expect(shardCaps("drip", DEFAULT_CAPS.drip)).toEqual(DEFAULT_CAPS.drip);
  });

  it("a refused request writes nothing to the shared counter", async () => {
    const wallet = `0x${"7".repeat(40)}`;
    for (let i = 0; i < DEFAULT_CAPS.qiefaucet.perWallet; i++) {
      expect((await takeQuota("qiefaucet", { wallet })).ok).toBe(true);
    }
    const before = (await usageToday())?.qiefaucet;
    const refused = await takeQuota("qiefaucet", { wallet });
    expect(refused).toMatchObject({ ok: false, reason: "wallet" });
    const after = (await usageToday())?.qiefaucet;
    expect(after?.used).toBe(before?.used);
  });

  it("an update that returns UNCHANGED leaves the document alone", async () => {
    const store = diskDocStore(dir);
    await store.update("same/doc", () => ({ n: 1 }));
    const r = await store.updateIf<{ n: number }>("same/doc", () => UNCHANGED);
    expect(r).toEqual({ n: 1 });
    expect(await store.updateIf("missing/one", () => UNCHANGED)).toBeNull();
    expect(await store.get("missing/one")).toBeNull();
  });
});

describe("published apps", () => {
  const app = {
    siteId: "site-123456",
    url: "https://tip-jar.devstation.online",
    name: "Tip Jar",
    owner: "0xaaa",
    hosted: "devstation" as const,
  };

  it("records once per site, and only its owner refreshes it", () => {
    let doc = upsertApp(null, app, 1);
    doc = upsertApp(doc, { ...app, name: "Tip Jar 2" }, 2);
    expect(doc.apps).toHaveLength(1);
    expect(doc.apps[0]).toMatchObject({
      name: "Tip Jar 2",
      publishedAt: 1,
      updatedAt: 2,
      showcase: false,
    });
    doc = upsertApp(doc, { ...app, owner: "0xbbb", name: "Hijack" }, 3);
    expect(doc.apps[0].name).toBe("Tip Jar 2");
  });

  it("only the owner shows it on the showcase", () => {
    const doc = upsertApp(null, app, 1);
    expect(applyShowcase(doc, "0xbbb", { siteId: app.siteId }, true, undefined).result).toBe(
      "not_owner",
    );
    expect(applyShowcase(doc, "0xaaa", { siteId: "nope-000000" }, true, undefined).result).toBe(
      "not_found",
    );
    // By URL, as the browser knows it (trailing slash and case aside).
    expect(
      applyShowcase(doc, "0xaaa", { url: "https://TIP-JAR.devstation.online/" }, true, undefined)
        .result,
    ).toBe("ok");
    const r = applyShowcase(doc, "0xAAA", { siteId: app.siteId }, true, "  Tips for creators  ");
    expect(r.result).toBe("ok");
    expect(r.doc.apps[0]).toMatchObject({ showcase: true, tagline: "Tips for creators" });
  });

  it("records from the retired /api/apps-deploy are not counted and are dropped on write", () => {
    const legacy = [
      // A Netlify site id on the operator's account, and one on the owner's.
      { ...app, siteId: "6f1c2a64-1b2c-4d5e-8f90-123456789abc", hosted: "devstation" as const },
      { ...app, siteId: "site-own-account", hosted: "own" as const },
    ].map((a) => ({ ...a, publishedAt: 1, updatedAt: 1, showcase: true }));
    expect(legacy.map(isHostedRecord)).toEqual([false, false]);
    expect(isHostedRecord(app)).toBe(true);
    const doc = upsertApp({ apps: legacy }, app, 2);
    expect(doc.apps.map((a) => a.siteId)).toEqual([app.siteId]);
    expect(removeApp({ apps: legacy }, "x", "0xaaa").apps).toEqual([]);
  });
});

describe("marketplace activity", () => {
  it("one count per person per day, and sources add up", () => {
    const first = markSeen(null, "b-x|clone|0xaaa");
    const again = markSeen(first.doc, "b-x|clone|0xaaa");
    expect([first.fresh, again.fresh]).toEqual([true, false]);
    const counts = addCount(addCount(null, "b-x", "clone"), "b-x", "download");
    expect(counts.counts["b-x"]).toEqual({ clone: 1, download: 1 });
    expect(mergeCounts(null, null)).toBeNull();
    expect(mergeCounts({ "b-x": { clone: 2, download: 0 } }, counts.counts)).toEqual({
      "b-x": { clone: 3, download: 1 },
    });
  });
});

describe("status", () => {
  const base: StatusInput = {
    aiConfigured: true,
    faucet: { configured: true, balanceWei: 100n * 10n ** 18n, dripWei: 10n ** 18n },
    sponsor: { configured: false, balanceWei: null },
    hostingConfigured: true,
    usage: {
      ai: { used: 10, cap: 100, wallets: 3, refused: 0 },
      drip: { used: 1, cap: 300, wallets: 1, refused: 0 },
      sponsor: { used: 0, cap: 200, wallets: 0, refused: 0 },
      publish: { used: 0, cap: 200, wallets: 0, refused: 0 },
    },
    blocks: { testnet: 100n, mainnet: 200n },
  };

  it("all well; a service not set up is not a failure", () => {
    const r = assessStatus(base);
    expect(r.ok).toBe(true);
    expect(r.services.sponsor.health).toBe("off");
    expect(r.services.drip.balance).toBe("100.00 QIE");
  });

  it("flags a low faucet, a used-up AI and a dead chain", () => {
    const r = assessStatus({
      ...base,
      faucet: { ...base.faucet, balanceWei: 5n * 10n ** 18n },
      usage: { ...base.usage!, ai: { used: 100, cap: 100, wallets: 9, refused: 4 } },
      blocks: { testnet: null, mainnet: 200n },
    });
    expect(r.ok).toBe(false);
    expect(r.services.drip.health).toBe("low");
    expect(r.services.ai.health).toBe("exhausted");
    expect(r.services.testnet.health).toBe("down");
    expect(assessStatus({ ...base, usage: null }).services.records.health).toBe("down");
  });

  it("publishing is reported off on Netlify when app addresses cannot be registered", async () => {
    expect(await hostingReady()).toBe(true);
    expect(assessStatus({ ...base, hostingConfigured: false }).services.publish.health).toBe("off");
    process.env.AWS_LAMBDA_FUNCTION_NAME = "server";
    resetAddressCheck();
    try {
      // On Netlify with no NETLIFY_SITE_TOKEN: files would be stored, but
      // no address would ever open.
      expect(await hostingReady()).toBe(false);
    } finally {
      delete process.env.AWS_LAMBDA_FUNCTION_NAME;
      resetAddressCheck();
    }
  });
});
