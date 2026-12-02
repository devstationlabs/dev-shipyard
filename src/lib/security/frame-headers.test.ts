import { describe, expect, it } from "bun:test";
import { frameHeaders, REMIX_PLUGIN_PATH, withFrameHeaders } from "./frame-headers";

describe("frame headers", () => {
  it("no page may be framed, except the Remix plugin by Remix", () => {
    expect(frameHeaders("/overview")).toEqual({
      "content-security-policy": "frame-ancestors 'none'",
      "x-frame-options": "DENY",
    });
    const remix = frameHeaders(REMIX_PLUGIN_PATH, null);
    expect(remix["content-security-policy"]).toBe(
      "frame-ancestors 'self' https://app.remix.live https://remix.ethereum.org https://remix-alpha.ethereum.org https://remix-beta.ethereum.org https://remix.live",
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
