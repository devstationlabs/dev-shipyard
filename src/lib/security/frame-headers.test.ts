import { describe, expect, it } from "bun:test";
import {
  CSP_REPORT_PATH,
  ENFORCED_PAGE_DIRECTIVES,
  PAGE_SECURITY_HEADERS,
  REPORT_ONLY_CSP,
  pageReportOnlyCsp,
  scriptNonce,
  frameHeaders,
  REMIX_PLUGIN_PATH,
  withFrameHeaders,
} from "./frame-headers";

describe("frame headers", () => {
  it("no page may be framed, except the Remix plugin by Remix", () => {
    expect(frameHeaders("/overview")).toEqual({
      "content-security-policy":
        "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
      "x-frame-options": "DENY",
    });
    const remix = frameHeaders(REMIX_PLUGIN_PATH, null);
    expect(remix["content-security-policy"]).toBe(
      "frame-ancestors 'self' https://app.remix.live https://remix.ethereum.org https://remix-alpha.ethereum.org https://remix-beta.ethereum.org https://remix.live; object-src 'none'; base-uri 'self'; form-action 'self'",
    );
    expect(remix["x-frame-options"]).toBeUndefined();
    // In the Remix inside DevStation, DevStation's Remix host is an ancestor too.
    expect(
      frameHeaders(REMIX_PLUGIN_PATH, "https://ide.devstation.online")["content-security-policy"],
    ).toContain("https://ide.devstation.online");
    // A look-alike path is not the plugin.
    expect(frameHeaders("/remix-plugin-evil")["x-frame-options"]).toBe("DENY");
  });

  it("only touches HTML, and keeps a policy a route set itself", async () => {
    const html = withFrameHeaders(
      new Response("<p>x</p>", { headers: { "content-type": "text/html; charset=utf-8" } }),
      "/overview",
    );
    expect(html.headers.get("x-frame-options")).toBe("DENY");
    expect(await html.text()).toBe("<p>x</p>");
    const json = withFrameHeaders(Response.json({ ok: true }), "/overview");
    expect(json.headers.get("x-frame-options")).toBeNull();
    const own = withFrameHeaders(
      new Response("", {
        headers: { "content-type": "text/html", "content-security-policy": "default-src 'self'" },
      }),
      "/x",
    );
    expect(own.headers.get("content-security-policy")).toBe("default-src 'self'");
    // ...and still gets the other page headers.
    expect(own.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("pages carry referrer, permissions and a report-only script policy", () => {
    const html = withFrameHeaders(
      new Response("<p>x</p>", { headers: { "content-type": "text/html" } }),
      "/overview",
    );
    expect(html.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(html.headers.get("permissions-policy")).toContain("camera=()");
    const csp = html.headers.get("content-security-policy-report-only") ?? "";
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain(`report-uri ${CSP_REPORT_PATH}`);
    // Report-only never replaces the enforced frame policy.
    expect(html.headers.get("content-security-policy")).toBe(
      `frame-ancestors 'none'; ${ENFORCED_PAGE_DIRECTIVES}`,
    );
  });

  it("pages carry HSTS for every subdomain and an opener policy that keeps wallet popups", () => {
    const html = withFrameHeaders(
      new Response("<p>x</p>", { headers: { "content-type": "text/html" } }),
      "/overview",
    );
    expect(html.headers.get("strict-transport-security")).toBe(
      "max-age=31536000; includeSubDomains",
    );
    expect(html.headers.get("cross-origin-opener-policy")).toBe("same-origin-allow-popups");
    // The Remix plugin is framed, never opened: COOP is harmless there, and
    // its frame-ancestors still lets Remix in.
    const plugin = withFrameHeaders(
      new Response("<p>x</p>", { headers: { "content-type": "text/html" } }),
      REMIX_PLUGIN_PATH,
    );
    expect(plugin.headers.get("content-security-policy")).toContain("https://remix.live");
    expect(plugin.headers.get("content-security-policy")).toContain("object-src 'none'");
  });

  it("a page's report-only script policy names its own nonce and strict-dynamic", () => {
    const a = scriptNonce();
    const b = scriptNonce();
    expect(a).not.toBe(b);
    expect(atob(a)).toHaveLength(16);
    const html = withFrameHeaders(
      new Response("<p>x</p>", { headers: { "content-type": "text/html" } }),
      "/overview",
      a,
    );
    const csp = html.headers.get("content-security-policy-report-only") ?? "";
    expect(csp).toBe(pageReportOnlyCsp(a));
    expect(csp).toContain(`script-src 'nonce-${a}' 'strict-dynamic' 'self'`);
    // Everything else is the static policy unchanged.
    expect(csp.replace(`'nonce-${a}' 'strict-dynamic' `, "")).toBe(REPORT_ONLY_CSP);
    // The script policy stays report-only: the enforced header is unchanged.
    expect(html.headers.get("content-security-policy")).not.toContain("script-src");
  });

  it("netlify.toml sends static files the same policies", async () => {
    const toml = await Bun.file(new URL("../../../netlify.toml", import.meta.url)).text();
    const value = (name: string) => toml.match(new RegExp(`^\\s*${name} = "([^"]+)"`, "m"))?.[1];
    expect(value("content-security-policy-report-only")).toBe(REPORT_ONLY_CSP);
    expect(value("content-security-policy")).toBe(frameHeaders("/x")["content-security-policy"]);
    expect(value("strict-transport-security")).toBe(
      PAGE_SECURITY_HEADERS["strict-transport-security"],
    );
    expect(value("cross-origin-opener-policy")).toBe(
      PAGE_SECURITY_HEADERS["cross-origin-opener-policy"],
    );
  });
});

describe("the Remix directory profile", () => {
  it("points at the plugin page and names it as Remix expects", async () => {
    const profile = await Bun.file(
      new URL("../../../public/remix/profile.json", import.meta.url),
    ).json();
    expect(new URL(profile.url).pathname).toBe(REMIX_PLUGIN_PATH);
    expect(profile).toMatchObject({ name: "qie", location: "sidePanel", targets: ["remix"] });
    expect(profile.url.startsWith("https://")).toBe(true);
  });
});
