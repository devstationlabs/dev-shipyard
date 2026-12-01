import { afterEach, describe, expect, it } from "bun:test";
import { appsDomain, consoleOrigin, publicSiteUrl } from "./domains";

// Only the variables this file sets are put back: replacing process.env as a
// whole would also drop what other test files set up (PUBLISH_DIR, …).
const KEYS = ["APPS_DOMAIN", "PUBLIC_DOMAIN", "CONSOLE_ORIGIN"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("runner domains", () => {
  it("defaults to production", () => {
    expect(appsDomain({})).toBe("devstation.online");
    expect(publicSiteUrl({})).toBe("https://devstation.online");
    expect(consoleOrigin({})).toBe("https://console.devstation.online");
  });

  // canServe() itself is tested in publish.test.ts: importing publish.ts here
  // would fix its PUBLISH_DIR before that file sets a temporary one.
  it("reads the apps domain from the environment", () => {
    process.env.APPS_DOMAIN = "apps.devstation.qie.digital";
    expect(appsDomain()).toBe("apps.devstation.qie.digital");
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
