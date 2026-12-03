import { describe, expect, test } from "bun:test";
import appHosts, { appsDomain, config } from "../../../netlify/edge-functions/app-hosts";
import { APP_REWRITE_PREFIX } from "./sites";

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
});
