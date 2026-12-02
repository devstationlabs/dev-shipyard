import { describe, expect, test } from "bun:test";
import { CLAIM_COOKIE, sealClaims, withOwner } from "@/lib/agent-access/claims.server";
import { Route } from "@/routes/api.publish";
import { publishedAppSlug, servePublishedApp } from "@/lib/publish/serve.server";
import {
  APP_REWRITE_PREFIX,
  cleanLabel,
  cleanPath,
  draftLabel,
  edgeRewrite,
  isReservedLabel,
  judgeSlug,
  requestedFile,
  rootSiteFiles,
  slugFromHost,
} from "@/lib/publish/sites";
import { siteStore } from "@/lib/publish/sites.server";
import { appsOf, publishedCounts } from "@/lib/records/apps.server";

// Publishing apps to <name>.devstation.online from the console's own store:
// only the signed wallet publishes under itself, nobody overwrites another
// wallet's site, paths cannot climb out of a site, and an app's hostname
// serves that app with headers that keep it in its box.

process.env.SESSION_SECRET ??= "test-secret-for-publish-tests-000000000000";

type Handler = (ctx: { request: Request }) => Promise<Response>;
const H = (Route as unknown as { options: { server: { handlers: Record<string, Handler> } } })
  .options.server.handlers;

const ME = "0x1111111111111111111111111111111111111111";
const OTHER = "0x2222222222222222222222222222222222222222";
const cookie = (owner: string) => `${CLAIM_COOKIE}=${sealClaims(withOwner(null, owner))}`;
const T = Date.now().toString(36);
const NAME = `orbit-${T}`;

const req = (method: string, query = "", body?: unknown, who?: string) =>
  new Request(`https://console.devstation.online/api/publish${query}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: "https://console.devstation.online",
      ...(who ? { cookie: cookie(who) } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const json = async (r: Response) => ({ status: r.status, body: (await r.json()) as any }); // eslint-disable-line @typescript-eslint/no-explicit-any

const files = {
  "index.html": "<!doctype html><title>Orbit</title><h1>Orbit</h1>",
  "assets/app.js": "console.log('orbit')",
};

describe("publishing", () => {
  test("needs a signed wallet, and only under that wallet", async () => {
    expect(
      (await H.POST({ request: req("POST", "", { slug: NAME, files, owner: ME }) })).status,
    ).toBe(401);
    const r = await H.POST({ request: req("POST", "", { slug: NAME, files, owner: OTHER }, ME) });
    expect(r.status).toBe(403);
  });

  test("publishes, and the address then reads as yours", async () => {
    const r = await json(
      await H.POST({ request: req("POST", "", { slug: NAME, files, owner: ME }, ME) }),
    );
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      ok: true,
      slug: NAME,
      url: `https://${NAME}.devstation.online`,
    });
    const mine = await json(await H.GET({ request: req("GET", `?slug=${NAME}`, undefined, ME) }));
    expect(mine.body.state).toBe("yours");
    const theirs = await json(await H.GET({ request: req("GET", `?slug=${NAME}`) }));
    expect(theirs.body.state).toBe("taken");
    expect(theirs.body.suggestions.length).toBeGreaterThan(0);
    const list = await json(await H.GET({ request: req("GET", `?owner=${ME}`, undefined, ME) }));
    expect(list.body.sites.map((s: { slug: string }) => s.slug)).toContain(NAME);
    // Somebody else's list is not yours to read.
    expect((await H.GET({ request: req("GET", `?owner=${OTHER}`, undefined, ME) })).status).toBe(
      403,
    );
  });

  test("another wallet cannot take the name, but may be given the nearest free one", async () => {
    const r = await json(
      await H.POST({ request: req("POST", "", { slug: NAME, files, owner: OTHER }, OTHER) }),
    );
    expect(r.status).toBe(400);
    const moved = await json(
      await H.POST({
        request: req("POST", "", { slug: NAME, files, owner: OTHER, fallback: true }, OTHER),
      }),
    );
    expect(moved.body.ok).toBe(true);
    expect(moved.body.renamedFrom).toBe(NAME);
    expect(moved.body.slug).not.toBe(NAME);
  });

  test("refuses unsafe paths, apps without index.html, and reserved names", async () => {
    const bad = await json(
      await H.POST({
        request: req(
          "POST",
          "",
          { slug: `x-${T}`, files: { "../x.html": "x", "index.html": "x" }, owner: ME },
          ME,
        ),
      }),
    );
    expect(bad.status).toBe(400);
    const noIndex = await json(
      await H.POST({
        request: req("POST", "", { slug: `y-${T}`, files: { "a.html": "x" }, owner: ME }, ME),
      }),
    );
    expect(noIndex.body.message).toContain("index.html");
    const reserved = await json(await H.GET({ request: req("GET", "?slug=console") }));
    expect(reserved.body.state).toBe("unusable");
  });
});

describe("serving <name>.devstation.online", () => {
  const visit = (host: string, path = "/") =>
    new Request(`https://${host}${path}`, { headers: { host } });

  test("DevStation's own hosts are never served as apps", () => {
    for (const host of [
      "console.devstation.online",
      "hackathon.devstation.online",
      "docs.devstation.online",
      "ide.devstation.online",
      "www.devstation.online",
      "devstation.online",
      "a.b.devstation.online",
      "evil.example",
    ])
      expect(publishedAppSlug(visit(host))).toBeNull();
    expect(publishedAppSlug(visit(`${NAME}.devstation.online`))).toBe(NAME);
  });

  test("X-Forwarded-Host is ignored: the host the request was made to decides", () => {
    const forged = (host: string, forwarded: string) =>
      new Request(`https://${host}/`, { headers: { host, "x-forwarded-host": forwarded } });
    expect(publishedAppSlug(forged("console.devstation.online", `${NAME}.devstation.online`))).toBe(
      null,
    );
    expect(publishedAppSlug(forged(`${NAME}.devstation.online`, "console.devstation.online"))).toBe(
      NAME,
    );
  });

  test("serves the app's files with protective headers, and index.html for its routes", async () => {
    const page = await servePublishedApp(visit(`${NAME}.devstation.online`), NAME);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<h1>Orbit</h1>");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors");
    const js = await servePublishedApp(visit(`${NAME}.devstation.online`, "/assets/app.js"), NAME);
    expect(js.headers.get("content-type")).toContain("javascript");
    const route = await servePublishedApp(
      visit(`${NAME}.devstation.online`, "/dashboard/settings"),
      NAME,
    );
    expect(await route.text()).toContain("<h1>Orbit</h1>");
    const post = await servePublishedApp(
      new Request(`https://${NAME}.devstation.online/`, { method: "POST" }),
      NAME,
    );
    expect(post.status).toBe(405);
    const missing = await servePublishedApp(
      visit(`nothing-${T}.devstation.online`),
      `nothing-${T}`,
    );
    expect(missing.status).toBe(404);
  });

  test("a missing file with a type is a 404, not the app's index.html", async () => {
    const host = `${NAME}.devstation.online`;
    for (const path of ["/missing.js", "/img/logo.png", "/styles.css"]) {
      const r = await servePublishedApp(visit(host, path), NAME);
      expect(r.status).toBe(404);
      expect(await r.text()).not.toContain("<h1>Orbit</h1>");
    }
  });

  test("the edge's rewrite prefix is taken off before the file is looked up", async () => {
    const js = await servePublishedApp(
      visit(`${NAME}.devstation.online`, `${APP_REWRITE_PREFIX}/assets/app.js`),
      NAME,
    );
    expect(js.status).toBe(200);
    expect(await js.text()).toContain("orbit");
    const home = await servePublishedApp(
      visit(`${NAME}.devstation.online`, `${APP_REWRITE_PREFIX}/`),
      NAME,
    );
    expect(await home.text()).toContain("<h1>Orbit</h1>");
  });

  test("only the owner takes a site down", async () => {
    expect(
      (await H.DELETE({ request: req("DELETE", "", { slug: NAME, owner: OTHER }, OTHER) })).status,
    ).toBe(404);
    expect(
      (await H.DELETE({ request: req("DELETE", "", { slug: NAME, owner: ME }, ME) })).status,
    ).toBe(200);
    const gone = await servePublishedApp(visit(`${NAME}.devstation.online`), NAME);
    expect(gone.status).toBe(404);
    // Its files are deleted, not just hidden: only the tombstone is left.
    const store = (await siteStore())!;
    expect(await store.list(`file/${NAME}/`)).toEqual([]);
    expect(await store.get<unknown>(`site/${NAME}`)).toEqual({ removedAt: expect.any(Number) });
    // And it no longer counts for the leaderboard or the owner's list.
    expect((await appsOf(ME))?.some((x) => x.siteId === `site-${NAME}`)).toBe(false);
    expect((await publishedCounts())?.[ME.toLowerCase()] ?? 0).toBe(0);
  });
});

describe("path and host rules", () => {
  test("paths cannot climb out of a site", () => {
    for (const p of ["../a", "a/../b", "/abs", "a\\b", "a//b", "./a", "a/\0b"])
      expect(cleanPath(p)).toBeNull();
    expect(cleanPath("assets/app.js")).toBe("assets/app.js");
    expect(requestedFile("/")).toBe("index.html");
    expect(requestedFile("/docs/")).toBe("docs/index.html");
    expect(requestedFile("/%2e%2e/secret")).toBeNull();
    expect(requestedFile("/%E0%A4%A")).toBeNull();
  });

  test("hosts map to names only when they are one label under the domain", () => {
    expect(slugFromHost("my-app.devstation.online:443", "devstation.online")).toBe("my-app");
    expect(slugFromHost("MY-APP.devstation.online", "devstation.online")).toBe("my-app");
    expect(slugFromHost("my_app.devstation.online", "devstation.online")).toBeNull();
    expect(slugFromHost("123.devstation.online", "devstation.online")).toBeNull();
  });
});

describe("what is stored", () => {
  const visit = (host: string, path = "/") =>
    new Request(`https://${host}${path}`, { headers: { host } });

  test("an app whose files all sit in one folder is lifted out of it", async () => {
    const slug = `boxed-${T}`;
    const r = await json(
      await H.POST({
        request: req(
          "POST",
          "",
          {
            slug,
            owner: ME,
            files: { "dist/index.html": "<h1>Boxed</h1>", "dist/assets/a.js": "1" },
          },
          ME,
        ),
      }),
    );
    expect(r.body.ok).toBe(true);
    const page = await servePublishedApp(visit(`${slug}.devstation.online`), slug);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<h1>Boxed</h1>");
    const js = await servePublishedApp(visit(`${slug}.devstation.online`, "/assets/a.js"), slug);
    expect(js.status).toBe(200);
  });

  test("index.html only in one of several folders is refused, saying why", () => {
    const r = rootSiteFiles([
      ["site/index.html", "x"],
      ["other/readme.txt", "y"],
    ]);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toContain("index.html at the top");
    expect(rootSiteFiles([["a/b.html", "x"]]).ok).toBe(false);
    expect(
      rootSiteFiles([
        ["index.html", "x"],
        ["a/index.html", "y"],
      ]),
    ).toEqual({
      ok: true,
      files: [
        ["index.html", "x"],
        ["a/index.html", "y"],
      ],
    });
  });

  test("folders, 404.html, and a republish deleting the version it replaced", async () => {
    const slug = `pages-${T}`;
    const publish = (files: Record<string, string>) =>
      H.POST({ request: req("POST", "", { slug, owner: ME, files }, ME) });
    expect(
      (
        await publish({
          "index.html": "<h1>Home</h1>",
          "docs/index.html": "<h1>Docs</h1>",
          "404.html": "<h1>Lost</h1>",
        })
      ).status,
    ).toBe(200);
    const host = `${slug}.devstation.online`;
    const bare = await servePublishedApp(visit(host, "/docs?x=1"), slug);
    expect(bare.status).toBe(301);
    expect(bare.headers.get("location")).toBe("/docs/?x=1");
    expect(await (await servePublishedApp(visit(host, "/docs/"), slug)).text()).toContain("Docs");
    const lost = await servePublishedApp(visit(host, "/nope.png"), slug);
    expect(lost.status).toBe(404);
    expect(await lost.text()).toContain("Lost");

    const store = (await siteStore())!;
    const versions = async () =>
      new Set((await store.list(`file/${slug}/`)).map((k) => k.split("/")[2]));
    expect((await versions()).size).toBe(1);
    expect((await publish({ "index.html": "<h1>Two</h1>" })).status).toBe(200);
    expect((await versions()).size).toBe(1);
    expect(await store.list(`file/${slug}/`)).toHaveLength(1);
    expect(await (await servePublishedApp(visit(host), slug)).text()).toContain("Two");
  });
});

describe("names kept from users", () => {
  test("sign-in, wallet and QIE names, admin*/www*, punycode and DevStation look-alikes", () => {
    for (const name of [
      "wallet",
      "login",
      "signin",
      "signup",
      "auth",
      "account",
      "accounts",
      "verify",
      "secure",
      "support",
      "help",
      "qie",
      "qiedex",
      "qielend",
      "qieid",
      "faucet",
      "airdrop",
      "claim",
      "bridge",
      "swap",
      "metamask",
      "walletconnect",
      "official",
      "team",
      "admin",
      "admin-panel",
      "administrator",
      "mail",
      "www",
      "www2",
      "console",
      "hackathon",
      "docs",
      "ide",
      "xn--80ak6aa92e",
      "devstation",
      "devstation-login",
      "my-devstation",
    ]) {
      expect(isReservedLabel(name)).toBe(true);
    }
    expect(judgeSlug("devstation-wallet", ME, null).state).toBe("unusable");
    expect(judgeSlug("Wallet", ME, null).reason).toBe("reserved");
    expect(judgeSlug("tip-jar", ME, null).state).toBe("free");
    expect(slugFromHost("xn--80ak6aa92e.devstation.online", "devstation.online")).toBeNull();
    expect(slugFromHost("login.devstation.online", "devstation.online")).toBeNull();
  });
});

describe("the address field", () => {
  test("cleans as the server does, but lets a hyphen be typed", () => {
    expect(draftLabel("My App-")).toBe("my-app-");
    expect(cleanLabel("My App-")).toBe("my-app");
    expect(draftLabel("--Orbit!!")).toBe("orbit-");
    expect(draftLabel("x".repeat(60))).toHaveLength(40);
    expect(cleanLabel("  Tip  Jar ")).toBe("tip-jar");
  });
});

describe("the edge in front of app hosts", () => {
  const at = (u: string) => edgeRewrite(new URL(u), "devstation.online");

  test("an app's host goes to the server, whatever the path", () => {
    expect(at("https://orbit.devstation.online/sw.js")).toBe(`${APP_REWRITE_PREFIX}/sw.js`);
    expect(at("https://orbit.devstation.online/_ds/app.js?v=1")).toBe(
      `${APP_REWRITE_PREFIX}/_ds/app.js?v=1`,
    );
    expect(at("https://orbit.devstation.online/")).toBe(`${APP_REWRITE_PREFIX}/`);
    // Already rewritten: left alone, so it cannot loop.
    expect(at(`https://orbit.devstation.online${APP_REWRITE_PREFIX}/x`)).toBeNull();
  });

  test("DevStation's own hosts pass through untouched", () => {
    for (const host of [
      "devstation.online",
      "www.devstation.online",
      "console.devstation.online",
      "hackathon.devstation.online",
      "docs.devstation.online",
      "ide.devstation.online",
      "a.b.devstation.online",
      "devstation-console.netlify.app",
    ])
      expect(at(`https://${host}/sw.js`)).toBeNull();
  });

  test("a separate apps domain works the same way", () => {
    const apps = (u: string) => edgeRewrite(new URL(u), "devstation-apps.net");
    expect(apps("https://orbit.devstation-apps.net/icon.png")).toBe(
      `${APP_REWRITE_PREFIX}/icon.png`,
    );
    expect(apps("https://orbit.devstation.online/icon.png")).toBeNull();
    expect(apps("https://console.devstation.online/")).toBeNull();
  });
});
