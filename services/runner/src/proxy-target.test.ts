import { describe, expect, test } from "bun:test";
import { proxyTarget } from "./proxy-target";

describe("proxyTarget", () => {
  test("takes DevStation's model address", () => {
    const t = { url: "https://console.devstation.online/api/agent/model", token: "PASS" };
    expect(proxyTarget(t)).toEqual(t);
  });

  test("takes the standalone agent site's address", () => {
    const t = { url: "https://agent.example/api/model", token: "PASS" };
    expect(proxyTarget(t)).toEqual(t);
  });

  test("refuses any other address, a missing token or an oversized one", () => {
    expect(proxyTarget({ url: "https://x/api/agent/model/relay", token: "t" })).toBeUndefined();
    expect(proxyTarget({ url: "https://x/evil?u=/api/model", token: "t" })).toBeUndefined();
    expect(proxyTarget({ url: "https://x/api/model" })).toBeUndefined();
    expect(proxyTarget({ url: "https://x/api/model", token: "t".repeat(4001) })).toBeUndefined();
    expect(proxyTarget(null)).toBeUndefined();
  });
});
