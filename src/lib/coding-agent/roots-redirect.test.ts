import { describe, expect, test } from "bun:test";
import { rootsRedirect } from "./roots-redirect";

const go = (u: string, root = "devstation.online") => rootsRedirect(new URL(u), root);

describe("rootsRedirect", () => {
  test("the old agent site moves to the console's /agent, page and query kept", () => {
    expect(go("https://roots.devstation.online/")).toBe("https://console.devstation.online/agent");
    expect(go("https://roots.devstation.online/?project=abc")).toBe(
      "https://console.devstation.online/agent?project=abc",
    );
    expect(go("https://roots.devstation.online/credits")).toBe(
      "https://console.devstation.online/agent/credits",
    );
    expect(go("https://ROOTS.devstation.online/admin/stats")).toBe(
      "https://console.devstation.online/agent/admin/stats",
    );
  });

  test("its docs go to the docs site", () => {
    expect(go("https://roots.devstation.online/docs/coding-agent")).toBe(
      "https://docs.devstation.online/coding-agent",
    );
    expect(go("https://roots.devstation.online/docs")).toBe("https://docs.devstation.online");
  });

  test("every other host is left alone", () => {
    expect(go("https://console.devstation.online/agent")).toBeNull();
    expect(go("https://devstation.online/")).toBeNull();
    expect(go("https://roots.example.com/")).toBeNull();
    expect(go("https://myapp.devstation.online/")).toBeNull();
    expect(go("https://roots.devstation.online/", "")).toBeNull();
  });
});
