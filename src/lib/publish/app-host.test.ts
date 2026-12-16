import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { diskDocStore, type DocStore } from "@/lib/records/doc-store.server";
import {
  addAppHost,
  capacityFor,
  claimAppHost,
  desiredSlugs,
  fullMessage,
  legacyAppsDomain,
  maxAppAliases,
  reconcileAppHosts,
  releaseAppHost,
  registersHosts,
  removeAppHost,
  siteHosts,
  targetAliases,
} from "./app-host.server";
import { publishSite, unpublishSite } from "./sites.server";

// Each published app's hostname is a domain alias of the site, set through
// Netlify's API, which only reads and writes the whole list. These run
// against a fake Netlify whose calls take time, so concurrent publishes
// really do interleave their reads and writes.

const D = "devstation.online";
const env = { NETLIFY_SITE_TOKEN: "tok", SITE_ID: "site-1" } as NodeJS.ProcessEnv;
const OWNER = "0x1111111111111111111111111111111111111111";
const OURS = [
  "console.devstation.online",
  "hackathon.devstation.online",
  "ide.devstation.online",
  "www.devstation.online",
  "roots.devstation.online",
];

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
/** An empty store. Unless `unseeded`, its list of apps that should have an
 *  address is started (empty) before anything is published, so each test
 *  says exactly which apps are wanted. */
async function freshStore(unseeded = false): Promise<DocStore> {
  const dir = mkdtempSync(join(tmpdir(), "aliases-"));
  dirs.push(dir);
  const store = diskDocStore(dir);
  if (!unseeded) await desiredSlugs(store);
  return store;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The same store, with every call taking a random while: in production the
 *  document and Netlify are both remote, and one publish's read of the
 *  document can come before another's write to it. */
function slow(store: DocStore): DocStore {
  const pause = () => sleep(Math.random() * 8);
  return {
    get: async (k) => (await pause(), store.get(k)),
    update: async (k, c) => (await pause(), store.update(k, c)),
    updateIf: async (k, c) => (await pause(), store.updateIf(k, c)),
    set: async (k, v) => (await pause(), store.set(k, v)),
    delete: async (k) => (await pause(), store.delete(k)),
    list: async (p) => (await pause(), store.list(p)),
  };
}

/** A Netlify site: GET and PATCH /sites/:id, each taking `latency()` ms
 *  between reading or writing the list and answering. */
function fakeNetlify(start: string[], latency: () => number = () => 5) {
  let aliases = [...start];
  const calls: string[] = [];
  let beforeRead: (() => void) | null = null;
  let afterWrite: (() => void) | null = null;
  const impl = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push(`${method} ${url}`);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer tok");
    if (method === "PATCH") {
      // The write lands after a while: anything read meanwhile is stale.
      await sleep(latency());
      aliases = [...JSON.parse(String(init!.body)).domain_aliases];
      const saved = [...aliases];
      afterWrite?.();
      return Response.json({ domain_aliases: saved });
    }
    beforeRead?.();
    const snapshot = [...aliases];
    await sleep(latency());
    return Response.json({ domain_aliases: snapshot });
  }) as unknown as typeof fetch;
  return {
    impl,
    calls,
    aliases: () => aliases,
    set: (next: string[]) => (aliases = [...next]),
    onRead: (fn: (() => void) | null) => (beforeRead = fn),
    onWrite: (fn: (() => void) | null) => (afterWrite = fn),
  };
}

async function publish(store: DocStore, slug: string) {
  const r = await publishSite(store, { slug, owner: OWNER, files: { "index.html": "x" } }, D);
  expect(r.ok).toBe(true);
}

describe("the alias list", () => {
  test("keeps every alias that is not an app's, and sets the app ones exactly", () => {
    const current = [
      ...OURS,
      "old-app.devstation.online",
      "other.example",
      "a.b.devstation.online",
    ];
    const want = new Set(["orbit.devstation.online"]);
    expect(targetAliases(current, want, D)).toEqual([
      ...OURS,
      "other.example",
      "a.b.devstation.online",
      "orbit.devstation.online",
    ]);
  });

  test("adds the hostname and keeps DevStation's own", async () => {
    const store = await freshStore();
    const n = fakeNetlify(OURS);
    await publish(store, "orbit");
    expect(await addAppHost(store, "orbit", D, { fetchImpl: n.impl, env })).toEqual({ ok: true });
    expect(n.aliases()).toEqual([...OURS, "orbit.devstation.online"]);
    expect(n.calls[0]).toBe("GET https://api.netlify.com/api/v1/sites/site-1");
  });

  test("does nothing when the list is already right, and removes only that one", async () => {
    const store = await freshStore();
    await publish(store, "orbit");
    const n = fakeNetlify([...OURS, "orbit.devstation.online"]);
    await addAppHost(store, "orbit", D, { fetchImpl: n.impl, env });
    expect(n.calls.filter((c) => c.startsWith("PATCH"))).toHaveLength(0);
    await removeAppHost(store, "orbit", D, { fetchImpl: n.impl, env });
    expect(n.aliases()).toEqual(OURS);
  });

  test("two concurrent publishes both end up with an address", async () => {
    for (let round = 0; round < 10; round++) {
      const store = slow(await freshStore());
      await Promise.all([publish(store, "alpha"), publish(store, "beta")]);
      const n = fakeNetlify(OURS, () => 2 + Math.random() * 10);
      const [a, b] = await Promise.all([
        addAppHost(store, "alpha", D, { fetchImpl: n.impl, env }),
        addAppHost(store, "beta", D, { fetchImpl: n.impl, env }),
      ]);
      expect([a.ok, b.ok]).toEqual([true, true]);
      expect(new Set(n.aliases())).toEqual(
        new Set([...OURS, "alpha.devstation.online", "beta.devstation.online"]),
      );
    }
  });

  test("a publish and an unpublish at once: the one stays, the other goes", async () => {
    for (let round = 0; round < 10; round++) {
      const store = slow(await freshStore());
      await Promise.all([publish(store, "keep"), publish(store, "gone"), publish(store, "new")]);
      await claimAppHost(store, "keep", 90);
      await claimAppHost(store, "gone", 90);
      const n = fakeNetlify(
        [...OURS, "keep.devstation.online", "gone.devstation.online"],
        () => 2 + Math.random() * 10,
      );
      await unpublishSite(store, "gone", OWNER);
      await Promise.all([
        addAppHost(store, "new", D, { fetchImpl: n.impl, env }),
        removeAppHost(store, "gone", D, { fetchImpl: n.impl, env }),
      ]);
      expect(new Set(n.aliases())).toEqual(
        new Set([...OURS, "keep.devstation.online", "new.devstation.online"]),
      );
    }
  });

  test("many publishes and unpublishes at once converge on exactly the live apps", async () => {
    const store = slow(await freshStore());
    const names = Array.from({ length: 8 }, (_, i) => `app-${i}`);
    await Promise.all(names.map((s) => publish(store, s)));
    const n = fakeNetlify(OURS, () => Math.random() * 15);
    await Promise.all(names.map((s) => addAppHost(store, s, D, { fetchImpl: n.impl, env })));
    await Promise.all(names.slice(0, 3).map((s) => unpublishSite(store, s, OWNER)));
    await Promise.all([
      ...names.slice(0, 3).map((s) => removeAppHost(store, s, D, { fetchImpl: n.impl, env })),
      ...names.slice(3).map((s) => addAppHost(store, s, D, { fetchImpl: n.impl, env })),
    ]);
    expect(new Set(n.aliases())).toEqual(
      new Set([...OURS, ...names.slice(3).map((s) => `${s}.${D}`)]),
    );
  });

  test("a stale write that lands after this one's is noticed and repaired", async () => {
    const store = await freshStore();
    await publish(store, "first");
    await publish(store, "second");
    const n = fakeNetlify(OURS);
    await addAppHost(store, "first", D, { fetchImpl: n.impl, env });
    await claimAppHost(store, "second", 90);
    // Another instance's write, computed before "second" was wanted, lands
    // just after ours and drops it.
    n.onWrite(() => {
      n.onWrite(null);
      n.set([...OURS, "first.devstation.online"]);
    });
    const r = await reconcileAppHosts(store, D, n.impl, env);
    expect(r.ok).toBe(true);
    expect(n.aliases()).toContain("second.devstation.online");
    expect(n.aliases()).toContain("first.devstation.online");
  });

  test("the first run starts from the live sites: no live app loses its address", async () => {
    const store = await freshStore(true);
    await publish(store, "live-one");
    await publish(store, "taken-down");
    await unpublishSite(store, "taken-down", OWNER);
    expect(await desiredSlugs(store)).toEqual(["live-one"]);
    const n = fakeNetlify([...OURS, "live-one.devstation.online", "taken-down.devstation.online"]);
    expect((await reconcileAppHosts(store, D, n.impl, env)).ok).toBe(true);
    // The removed site's address is collected; the live one's is kept.
    expect(n.aliases()).toEqual([...OURS, "live-one.devstation.online"]);
  });

  test("says why when Netlify refuses", async () => {
    const store = await freshStore();
    const refuse = (async () => new Response("no", { status: 401 })) as unknown as typeof fetch;
    const r = await addAppHost(store, "orbit", D, { fetchImpl: refuse, env });
    expect(r.ok).toBe(false);
  });
});

describe("how many apps can have an address", () => {
  test("NETLIFY_MAX_ALIASES sets it; 90 otherwise", () => {
    expect(maxAppAliases({} as NodeJS.ProcessEnv)).toBe(90);
    expect(maxAppAliases({ NETLIFY_MAX_ALIASES: "40" } as NodeJS.ProcessEnv)).toBe(40);
    expect(maxAppAliases({ NETLIFY_MAX_ALIASES: "nope" } as NodeJS.ProcessEnv)).toBe(90);
  });

  test("a new app past the limit is refused; one already counted is not", async () => {
    const store = await freshStore();
    const limited = { ...env, NETLIFY_MAX_ALIASES: "2" } as NodeJS.ProcessEnv;
    const n = fakeNetlify(OURS);
    for (const s of ["one", "two", "three"]) await publish(store, s);
    expect((await addAppHost(store, "one", D, { fetchImpl: n.impl, env: limited })).ok).toBe(true);
    expect((await addAppHost(store, "two", D, { fetchImpl: n.impl, env: limited })).ok).toBe(true);
    expect(await capacityFor(store, "three", 2)).toEqual({
      ok: false,
      full: true,
      limit: 2,
      message: fullMessage(2),
    });
    expect((await capacityFor(store, "two", 2)).ok).toBe(true);
    const refused = await addAppHost(store, "three", D, { fetchImpl: n.impl, env: limited });
    expect(refused).toMatchObject({ ok: false, full: true });
    expect(n.aliases()).not.toContain("three.devstation.online");
    expect(fullMessage(2)).toBe(
      "DevStation can host 2 live apps right now; it is full. Try again later or contact us.",
    );
    // Taking one down frees its place.
    await unpublishSite(store, "one", OWNER);
    await removeAppHost(store, "one", D, { fetchImpl: n.impl, env: limited });
    expect((await addAppHost(store, "three", D, { fetchImpl: n.impl, env: limited })).ok).toBe(
      true,
    );
  });

  test("two new apps racing for the last place: exactly one gets it", async () => {
    const store = await freshStore();
    for (const s of ["one", "two", "three"]) await publish(store, s);
    await claimAppHost(store, "one", 2);
    const [a, b] = await Promise.all([
      claimAppHost(store, "two", 2),
      claimAppHost(store, "three", 2),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
  });

  test("a place held by a site that is gone is given back when it is needed", async () => {
    const store = await freshStore();
    for (const s of ["one", "two"]) await publish(store, s);
    await claimAppHost(store, "one", 1);
    // Taken down without its address being released (a failed removal).
    await unpublishSite(store, "one", OWNER);
    expect((await claimAppHost(store, "two", 1)).ok).toBe(true);
    expect(await desiredSlugs(store)).toEqual(["two"]);
  });
});

describe("the token", () => {
  test("only NETLIFY_SITE_TOKEN registers addresses", async () => {
    expect(registersHosts({ NETLIFY: "true", NETLIFY_AUTH_TOKEN: "x" } as never)).toBe(false);
    expect(registersHosts({ NETLIFY: "true", NETLIFY_SITE_TOKEN: "x" } as never)).toBe(true);
    const r = await reconcileAppHosts(await freshStore(), D, fetch, {
      NETLIFY_AUTH_TOKEN: "operator",
      SITE_ID: "s",
    } as never);
    expect(r.ok).toBe(false);
  });

  test("finds the site by its domain when Netlify gives no id", async () => {
    const store = await freshStore();
    const n = fakeNetlify([]);
    await addAppHost(store, "orbit", D, {
      fetchImpl: n.impl,
      env: { NETLIFY_SITE_TOKEN: "tok" } as never,
    });
    expect(n.calls[0]).toBe("GET https://api.netlify.com/api/v1/sites/devstation.online");
  });
});

describe("old app hosts (LEGACY_APPS_DOMAIN)", () => {
  const N = "devstation.qie.digital";
  const OURS_NEW = ["console.devstation.qie.digital", "ide.devstation.qie.digital"];
  // The new domain's www. and every old host public/_redirects answers.
  const OWN = siteHosts(N, "devstation.online");
  const legacyEnv = { ...env, LEGACY_APPS_DOMAIN: " Devstation.Online " } as NodeJS.ProcessEnv;
  const reconcile = (store: DocStore, n: ReturnType<typeof fakeNetlify>, e = legacyEnv) =>
    reconcileAppHosts(store, N, n.impl, e, N);
  const want = async (store: DocStore, ...slugs: string[]) => {
    for (const s of slugs) {
      await publish(store, s);
      await claimAppHost(store, s, 90);
    }
  };

  test("is read from the environment, and ignored when unset or the same domain", () => {
    expect(legacyAppsDomain(legacyEnv, N)).toBe("devstation.online");
    expect(legacyAppsDomain(env, N)).toBeNull();
    expect(legacyAppsDomain({ LEGACY_APPS_DOMAIN: N } as NodeJS.ProcessEnv, N)).toBeNull();
  });

  test("the site's own hosts: www. and roots. on its domain, and every old host", () => {
    expect(siteHosts(N, null)).toEqual([
      "www.devstation.qie.digital",
      "roots.devstation.qie.digital",
    ]);
    expect(OWN).toEqual([
      "www.devstation.qie.digital",
      "roots.devstation.qie.digital",
      "devstation.online",
      "www.devstation.online",
      "console.devstation.online",
      "docs.devstation.online",
      "hackathon.devstation.online",
      "ide.devstation.online",
      "roots.devstation.online",
    ]);
  });

  test("each app keeps its old host too, in one write with the site's own hosts", async () => {
    const store = await freshStore();
    await want(store, "orbit", "qie-portfolio");
    const n = fakeNetlify([...OURS_NEW, "devstation.online", "console.devstation.online"]);
    expect((await reconcile(store, n)).ok).toBe(true);
    expect(new Set(n.aliases())).toEqual(
      new Set([
        ...OURS_NEW,
        ...OWN,
        "orbit.devstation.online",
        "orbit.devstation.qie.digital",
        "qie-portfolio.devstation.online",
        "qie-portfolio.devstation.qie.digital",
      ]),
    );
    // One write for the whole list: Netlify limits domain changes per hour.
    expect(n.calls.filter((c) => c.startsWith("PATCH"))).toHaveLength(1);
  });

  test("an unpublished app loses both hosts; the site's own hosts stay", async () => {
    const store = await freshStore();
    await want(store, "orbit");
    const n = fakeNetlify([...OURS_NEW, ...OWN]);
    await reconcile(store, n);
    await releaseAppHost(store, "orbit");
    await reconcile(store, n);
    expect(new Set(n.aliases())).toEqual(new Set([...OURS_NEW, ...OWN]));
  });

  test("nothing is written when the list is already right", async () => {
    const store = await freshStore();
    await want(store, "orbit");
    const n = fakeNetlify([
      ...OURS_NEW,
      ...OWN,
      "orbit.devstation.qie.digital",
      "orbit.devstation.online",
    ]);
    expect((await reconcile(store, n)).ok).toBe(true);
    expect(n.calls.filter((c) => c.startsWith("PATCH"))).toHaveLength(0);
  });

  test("the site's primary domain is never added as an alias", async () => {
    const store = await freshStore();
    let aliases = [...OURS_NEW];
    const site = (async (_url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") aliases = JSON.parse(String(init.body)).domain_aliases;
      return Response.json({ custom_domain: "devstation.online", domain_aliases: aliases });
    }) as unknown as typeof fetch;
    await reconcileAppHosts(store, N, site, legacyEnv, N);
    expect(aliases).not.toContain("devstation.online");
    expect(aliases).toContain("roots.devstation.online");
  });

  test("without LEGACY_APPS_DOMAIN an old host already on the list is left alone", async () => {
    const store = await freshStore();
    await want(store, "orbit");
    const n = fakeNetlify(["qie-portfolio.devstation.online"]);
    await reconcile(store, n, env);
    expect(n.aliases()).toEqual([
      "qie-portfolio.devstation.online",
      "orbit.devstation.qie.digital",
      "www.devstation.qie.digital",
      "roots.devstation.qie.digital",
    ]);
  });

  test("if Netlify refuses the old hosts, the new app hosts, www. and roots. are still set", async () => {
    const store = await freshStore();
    await want(store, "orbit");
    const n = fakeNetlify(OURS_NEW);
    const refuseOld = (async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH" && String(init.body).includes("devstation.online"))
        return Response.json({ message: "must be unique" }, { status: 422 });
      return n.impl(url, init);
    }) as unknown as typeof fetch;
    const r = await reconcileAppHosts(store, N, refuseOld, legacyEnv, N);
    expect(r.ok).toBe(true);
    expect(n.aliases()).toEqual([
      ...OURS_NEW,
      "orbit.devstation.qie.digital",
      "www.devstation.qie.digital",
      "roots.devstation.qie.digital",
    ]);
  });

  test("if Netlify refuses www. too, the app hosts are still set", async () => {
    const store = await freshStore();
    await want(store, "orbit");
    const n = fakeNetlify(OURS_NEW);
    const refuseOwn = (async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH" && String(init.body).includes("www."))
        return Response.json({ message: "must be unique" }, { status: 422 });
      return n.impl(url, init);
    }) as unknown as typeof fetch;
    expect((await reconcileAppHosts(store, N, refuseOwn, legacyEnv, N)).ok).toBe(true);
    expect(n.aliases()).toEqual([...OURS_NEW, "orbit.devstation.qie.digital"]);
  });

  test("the number of apps is halved while old hosts are kept", () => {
    expect(maxAppAliases(legacyEnv, N)).toBe(45);
    expect(maxAppAliases({ ...legacyEnv, NETLIFY_MAX_ALIASES: "40" } as NodeJS.ProcessEnv, N)).toBe(
      20,
    );
    expect(maxAppAliases(env, N)).toBe(90);
  });
});
