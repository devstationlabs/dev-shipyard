import { describe, expect, test } from "bun:test";
import appHosts, {
  appsDomain,
  config,
  legacyAppsDomain,
  legacyAppsRedirect,
  routeRequest,
} from "../../../netlify/edge-functions/app-hosts";
import { APP_REWRITE_PREFIX, edgeRewrite } from "./sites";

// netlify/edge-functions/app-hosts.ts, as Netlify runs it: before static
// files, on every path of every host.

const run = (url: string) => appHosts(new Request(url));

describe("the edge function in front of published apps", () => {
  test("runs on every path", () => {
    expect(config.path).toBe("/*");
  });

  test("sends an app host's every path to the server, so no console file answers there", () => {
    for (const path of ["/sw.js", "/favicon.svg", "/manifest.webmanifest", "/_ds/app.js", "/"]) {
      const out = run(`https://orbit.devstation.online${path}?a=1`);
      expect(out instanceof URL ? out.href : out).toBe(
        `https://orbit.devstation.online${APP_REWRITE_PREFIX}${path}?a=1`,
      );
    }
  });

  test("changes nothing for DevStation's own hosts", () => {
    for (const host of [
      "devstation.online",
      "www.devstation.online",
      "console.devstation.online",
      "hackathon.devstation.online",
      "docs.devstation.online",
      "ide.devstation.online",
      "devstation.netlify.app",
      "deploy-preview-1--devstation.netlify.app",
    ]) {
      expect(run(`https://${host}/sw.js`)).toBeUndefined();
      expect(run(`https://${host}/`)).toBeUndefined();
    }
  });

  test("sends the Coding Agent's old site to the console's /agent", () => {
    const out = run("https://roots.devstation.online/credits?x=1");
    expect(out).toBeInstanceOf(Response);
    const res = out as Response;
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://console.devstation.online/agent/credits?x=1");
  });

  test("reads the apps domain the way the build does", () => {
    expect(appsDomain(() => undefined)).toBe("devstation.online");
    const env = (vars: Record<string, string>) => (k: string) => vars[k];
    expect(appsDomain(env({ VITE_ROOT_DOMAIN: "staging.example" }))).toBe("staging.example");
    expect(
      appsDomain(env({ VITE_ROOT_DOMAIN: "devstation.online", VITE_APPS_DOMAIN: "Apps.Example " })),
    ).toBe("apps.example");
  });

  test("sends a published app's old address to its new one, path and query kept", () => {
    const go = (url: string) =>
      legacyAppsRedirect(new URL(url), "devstation.online", "devstation.qie.digital");
    expect(go("https://qie-portfolio.devstation.online/about/team?tab=2")).toBe(
      "https://qie-portfolio.devstation.qie.digital/about/team?tab=2",
    );
    expect(go("https://orbit.devstation.online/")).toBe("https://orbit.devstation.qie.digital/");
  });

  test("leaves the old domain's own hosts, deeper names and other domains alone", () => {
    const go = (host: string) =>
      legacyAppsRedirect(
        new URL(`https://${host}/x`),
        "devstation.online",
        "devstation.qie.digital",
      );
    for (const host of [
      "devstation.online",
      "www.devstation.online",
      "console.devstation.online",
      "docs.devstation.online",
      "hackathon.devstation.online",
      "ide.devstation.online",
      "roots.devstation.online",
      "a.b.devstation.online",
      "orbit.devstation.qie.digital",
      "devstation.qie.digital",
    ]) {
      expect(go(host)).toBeNull();
    }
  });

  test("does nothing without an old apps domain, or when it is the current one", () => {
    const url = new URL("https://orbit.devstation.online/");
    expect(legacyAppsRedirect(url, "", "devstation.qie.digital")).toBeNull();
    expect(legacyAppsRedirect(url, "devstation.online", "devstation.online")).toBeNull();
    expect(legacyAppsDomain(() => undefined)).toBe("");
    expect(legacyAppsDomain(() => " DevStation.Online ")).toBe("devstation.online");
    // Netlify's env is absent here, so the live function moves nothing.
    expect(run("https://orbit.devstation.online/")).toBeInstanceOf(URL);
  });

  test("serves apps under a new apps domain that is also the console's host", () => {
    const apps = "devstation.qie.digital";
    const at = (host: string) => edgeRewrite(new URL(`https://${host}/sw.js`), apps);
    expect(at("orbit.devstation.qie.digital")).toBe(`${APP_REWRITE_PREFIX}/sw.js`);
    expect(at("devstation.qie.digital")).toBeNull();
    expect(at("ide.devstation.qie.digital")).toBeNull();
  });
});

describe("after the move to devstation.qie.digital", () => {
  const moved = (vars: Record<string, string>) => (k: string) => vars[k];
  const qie = {
    VITE_APPS_DOMAIN: "devstation.qie.digital",
    LEGACY_APPS_DOMAIN: "devstation.online",
  };

  test("the old roots host is left to public/_redirects, which sends it to the new domain", () => {
    // Root domain unset (it defaults to devstation.online) or set to the old one.
    for (const env of [qie, { ...qie, VITE_ROOT_DOMAIN: "devstation.online" }]) {
      expect(routeRequest(new Request("https://roots.devstation.online/credits"), moved(env))).toBe(
        undefined,
      );
    }
  });

  test("a roots host on the current root domain still goes to the console", () => {
    const env = moved({ ...qie, VITE_ROOT_DOMAIN: "devstation.qie.digital" });
    const out = routeRequest(new Request("https://roots.devstation.qie.digital/x"), env);
    expect((out as Response).headers.get("location")).toBe(
      "https://console.devstation.qie.digital/agent/x",
    );
  });

  test("www. on the new domain is left to public/_redirects", () => {
    expect(
      routeRequest(new Request("https://www.devstation.qie.digital/explorer"), moved(qie)),
    ).toBe(undefined);
  });

  test("an old app address goes to the new one", () => {
    const out = routeRequest(
      new Request("https://qie-portfolio.devstation.online/a?b=1"),
      moved(qie),
    ) as Response;
    expect(out.status).toBe(301);
    expect(out.headers.get("location")).toBe("https://qie-portfolio.devstation.qie.digital/a?b=1");
  });
});
