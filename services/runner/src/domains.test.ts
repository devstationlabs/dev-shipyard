import { afterEach, describe, expect, it } from "bun:test";
import { appsDomain, consoleOrigin, publicSiteUrl } from "./domains";
import { canServe } from "./publish";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe("runner domains", () => {
  it("defaults to production", () => {
    expect(appsDomain({})).toBe("devstation.online");
    expect(publicSiteUrl({})).toBe("https://devstation.online");
    expect(consoleOrigin({})).toBe("https://console.devstation.online");
  });

  it("serves published apps under the configured domain only", () => {
    process.env.APPS_DOMAIN = "apps.devstation.qie.digital";
    expect(appsDomain()).toBe("apps.devstation.qie.digital");
    expect(canServe("tip-jar.devstation.online")).toBe(false);
    // A real site still has to exist on disk to be served; the domain check comes first.
    expect(canServe("evil.example.com")).toBe(false);
  });

  it("falls back to the public domain, cleaned", () => {
    expect(appsDomain({ PUBLIC_DOMAIN: " DevStation.QIE.digital/ " })).toBe(
      "devstation.qie.digital",
    );
    expect(consoleOrigin({ CONSOLE_ORIGIN: "https://devstation.qie.digital/" })).toBe(
      "https://devstation.qie.digital",
    );
  });
});
