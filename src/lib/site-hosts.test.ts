import { describe, expect, it } from "bun:test";
import {
  consoleHref,
  crossHostTarget,
  docsHref,
  hackathonHref,
  hostKind,
  siteHref,
  toInternalPath,
  toPublicPath,
} from "./site-hosts";

const ROOT = "devstation.online";

describe("which part of the app a hostname is", () => {
  it("names the three front doors, and nothing else", () => {
    expect(hostKind("devstation.online", ROOT)).toBe("site");
    expect(hostKind("www.devstation.online", ROOT)).toBe("site");
    expect(hostKind("docs.devstation.online", ROOT)).toBe("docs");
    expect(hostKind("console.devstation.online:443", ROOT)).toBe("console");
    // Published apps and the runner are someone else's hostnames.
    expect(hostKind("my-tip-jar.devstation.online", ROOT)).toBeNull();
    expect(hostKind("devstation-app-builder.netlify.app", ROOT)).toBeNull();
  });

  it("is one host with plain paths when no root domain is set", () => {
    expect(hostKind("docs.devstation.online", "")).toBeNull();
    expect(docsHref("/docs/cli", "")).toBe("/docs/cli");
    expect(consoleHref("/overview", "")).toBe("/overview");
  });
});

describe("docs.devstation.online", () => {
  it("serves docs at clean URLs", () => {
    expect(toInternalPath("docs", "/")).toBe("/docs");
    expect(toInternalPath("docs", "/cli/install")).toBe("/docs/cli/install");
    expect(toPublicPath("docs", "/docs")).toBe("/");
    expect(toPublicPath("docs", "/docs/cli/install")).toBe("/cli/install");
  });

  it("leaves API routes, server functions and files alone", () => {
    expect(toInternalPath("docs", "/api/listings")).toBe("/api/listings");
    expect(toInternalPath("docs", "/_serverFn/abc")).toBe("/_serverFn/abc");
    expect(toInternalPath("docs", "/favicon.svg")).toBe("/favicon.svg");
  });
});

describe("console.devstation.online", () => {
  it("opens on the tutorials workspace; the overview keeps its own address", () => {
    expect(toInternalPath("console", "/")).toBe("/learn");
    expect(toPublicPath("console", "/learn")).toBe("/");
    expect(toInternalPath("console", "/overview")).toBe("/overview");
    expect(toPublicPath("console", "/overview")).toBe("/overview");
    expect(toInternalPath("console", "/launchkit/marketplace")).toBe("/launchkit/marketplace");
  });
});

describe("links between the three", () => {
  it("builds absolute links when the root domain is set", () => {
    expect(docsHref("/docs/cli", ROOT)).toBe("https://docs.devstation.online/cli");
    expect(docsHref("/docs", ROOT)).toBe("https://docs.devstation.online");
    expect(consoleHref("/activity", ROOT)).toBe("https://console.devstation.online/activity");
    expect(consoleHref("/learn", ROOT)).toBe("https://console.devstation.online");
    expect(consoleHref("/overview", ROOT)).toBe("https://console.devstation.online/overview");
    expect(siteHref("/", ROOT)).toBe("https://devstation.online");
  });

  it("sends wrong-host requests where they belong, keeping the query", () => {
    expect(crossHostTarget("devstation.online", "/overview", "", ROOT)).toBe(
      "https://console.devstation.online/overview",
    );
    expect(crossHostTarget("devstation.online", "/learn", "", ROOT)).toBe(
      "https://console.devstation.online",
    );
    expect(
      crossHostTarget("devstation.online", "/launchkit/marketplace", "?kind=template", ROOT),
    ).toBe("https://console.devstation.online/launchkit/marketplace?kind=template");
    expect(crossHostTarget("devstation.online", "/docs/networks", "", ROOT)).toBe(
      "https://docs.devstation.online/networks",
    );
    expect(crossHostTarget("console.devstation.online", "/docs", "", ROOT)).toBe(
      "https://docs.devstation.online",
    );
    expect(crossHostTarget("docs.devstation.online", "/launchkit/deploy", "", ROOT)).toBe(
      "https://console.devstation.online/launchkit/deploy",
    );
  });

  it("leaves right-host requests, the landing page and API calls alone", () => {
    expect(crossHostTarget("devstation.online", "/", "", ROOT)).toBeNull();
    expect(crossHostTarget("devstation.online", "/api/publish", "", ROOT)).toBeNull();
    expect(crossHostTarget("console.devstation.online", "/overview", "", ROOT)).toBeNull();
    expect(crossHostTarget("docs.devstation.online", "/docs/cli", "", ROOT)).toBeNull();
    expect(crossHostTarget("localhost:5173", "/overview", "", ROOT)).toBeNull();
  });
});

describe("published app addresses", () => {
  it("builds and reads them for any apps domain", async () => {
    const { appUrl, appSlugFromUrl } = await import("./site-hosts");
    expect(appUrl("tip-jar", "devstation.qie.digital")).toBe(
      "https://tip-jar.devstation.qie.digital",
    );
    expect(
      appSlugFromUrl("https://tip-jar.devstation.qie.digital/", "devstation.qie.digital"),
    ).toBe("tip-jar");
    expect(
      appSlugFromUrl("https://tip-jar.devstation.online", "devstation.qie.digital"),
    ).toBeNull();
    expect(
      appSlugFromUrl("https://a.b.devstation.qie.digital", "devstation.qie.digital"),
    ).toBeNull();
    expect(appSlugFromUrl("not a url")).toBeNull();
  });
});

describe("hackathon.devstation.online", () => {
  const root = "devstation.online";
  it("is its own host, at clean URLs", () => {
    expect(hostKind("hackathon.devstation.online", root)).toBe("hackathon");
    expect(toInternalPath("hackathon", "/")).toBe("/hackathons");
    expect(toInternalPath("hackathon", "/qie-hackathon-3")).toBe("/hackathons/qie-hackathon-3");
    expect(toInternalPath("hackathon", "/api/auth")).toBe("/api/auth");
    expect(toPublicPath("hackathon", "/hackathons")).toBe("/");
    expect(toPublicPath("hackathon", "/hackathons/signin")).toBe("/signin");
  });

  it("sends hackathon pages there from any other host, and others back", () => {
    expect(crossHostTarget("console.devstation.online", "/hackathons", "", root)).toBe(
      "https://hackathon.devstation.online",
    );
    expect(crossHostTarget("devstation.online", "/hackathons/x", "?a=1", root)).toBe(
      "https://hackathon.devstation.online/x?a=1",
    );
    expect(crossHostTarget("hackathon.devstation.online", "/hackathons/x", "", root)).toBeNull();
    expect(crossHostTarget("hackathon.devstation.online", "/overview", "", root)).toBe(
      "https://console.devstation.online/overview",
    );
    expect(hackathonHref("/hackathons/signup", root)).toBe(
      "https://hackathon.devstation.online/signup",
    );
    expect(hackathonHref("/hackathons", "")).toBe("/hackathons");
  });
});
