import { describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { robotsTxt, SITEMAP_ROUTES, sitemapUrls, sitemapXml } from "./sitemap";

const ROOT = "devstation.online";

/** The route file that serves a path, in the flat file-route layout. */
function routeFileExists(path: string): boolean {
  const dir = join(import.meta.dir, "../../routes");
  if (path === "/") return existsSync(join(dir, "index.tsx"));
  const base = path.slice(1).replace(/\//g, ".");
  return ["", ".index"].some((suffix) => existsSync(join(dir, `${base}${suffix}.tsx`)));
}

describe("sitemap", () => {
  it("lists only pages that exist", () => {
    const featured = new Set(
      SITEMAP_ROUTES.hackathon.filter((p) => /^\/hackathons\/[^/]+$/.test(p)),
    );
    for (const path of Object.values(SITEMAP_ROUTES).flat()) {
      // Featured events are served by the dynamic /hackathons/$id route.
      if (featured.has(path) && !routeFileExists(path)) continue;
      expect(routeFileExists(path)).toBe(true);
    }
  });

  it("lists each host's own pages at the addresses used there", () => {
    const console = sitemapUrls(`https://console.${ROOT}`, `console.${ROOT}`, ROOT);
    expect(console).toContain(`https://console.${ROOT}/`);
    expect(console).toContain(`https://console.${ROOT}/launchkit/marketplace`);
    expect(console.some((u) => u.includes("/docs"))).toBe(false);

    const docs = sitemapUrls(`https://docs.${ROOT}`, `docs.${ROOT}`, ROOT);
    expect(docs).toContain(`https://docs.${ROOT}/`);
    expect(docs).toContain(`https://docs.${ROOT}/cli/install`);
    expect(docs.some((u) => u.includes("/docs/"))).toBe(false);

    const hack = sitemapUrls(`https://hackathon.${ROOT}`, `hackathon.${ROOT}`, ROOT);
    expect(hack).toContain(`https://hackathon.${ROOT}/`);
    expect(hack.some((u) => u.includes("/hackathons"))).toBe(false);

    expect(sitemapUrls(`https://${ROOT}`, ROOT, ROOT)).toEqual([`https://${ROOT}/`]);
  });

  it("lists every page at its plain path with no root domain", () => {
    const all = sitemapUrls("http://localhost:3000", "localhost:3000", "");
    expect(all).toContain("http://localhost:3000/docs/cli");
    expect(all).toContain("http://localhost:3000/hackathons");
    expect(new Set(all).size).toBe(all.length);
  });

  it("writes valid, escaped XML and a robots file that points at it", () => {
    const xml = sitemapXml(["https://a.test/?x=1&y=2"]);
    expect(xml).toContain("<loc>https://a.test/?x=1&amp;y=2</loc>");
    expect(xml.startsWith('<?xml version="1.0"')).toBe(true);
    expect(robotsTxt("https://docs.devstation.online/")).toContain(
      "Sitemap: https://docs.devstation.online/sitemap.xml",
    );
  });
});
