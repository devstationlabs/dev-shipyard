import { afterEach, describe, expect, it } from "bun:test";
import { configuredHosts } from "./request-host.server";

const saved = { o: process.env.PUBLIC_ORIGINS, r: process.env.VITE_ROOT_DOMAIN };
afterEach(() => {
  process.env.PUBLIC_ORIGINS = saved.o;
  process.env.VITE_ROOT_DOMAIN = saved.r;
  if (saved.o === undefined) delete process.env.PUBLIC_ORIGINS;
  if (saved.r === undefined) delete process.env.VITE_ROOT_DOMAIN;
});

describe("pinned public hosts", () => {
  it("trust the hackathon host when the console's is pinned", () => {
    process.env.PUBLIC_ORIGINS = "https://console.devstation.online";
    process.env.VITE_ROOT_DOMAIN = "devstation.online";
    const hosts = configuredHosts();
    expect(hosts.has("console.devstation.online")).toBe(true);
    expect(hosts.has("hackathon.devstation.online")).toBe(true);
    // Never the Remix host: it must not be able to ask for sign-ins.
    expect(hosts.has("ide.devstation.online")).toBe(false);
  });

  it("add nothing when nothing is pinned", () => {
    delete process.env.PUBLIC_ORIGINS;
    process.env.VITE_ROOT_DOMAIN = "devstation.online";
    expect(configuredHosts().size).toBe(0);
  });
});
