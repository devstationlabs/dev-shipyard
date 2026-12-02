import { describe, expect, it } from "bun:test";
import { violationsOf } from "@/routes/api.csp-report";

describe("CSP violation reports", () => {
  it("reads the legacy report and drops query strings", () => {
    const v = violationsOf({
      "csp-report": {
        "document-uri": "https://console.devstation.online/overview?token=secret",
        "effective-directive": "script-src-elem",
        "blocked-uri": "https://evil.example/x.js?k=1",
      },
    });
    expect(v).toEqual([
      {
        directive: "script-src-elem",
        blocked: "https://evil.example/x.js",
        page: "https://console.devstation.online/overview",
      },
    ]);
  });

  it("reads the Reporting API's array, at most ten", () => {
    const one = { type: "csp-violation", body: { effectiveDirective: "connect-src" } };
    expect(violationsOf(Array.from({ length: 30 }, () => one))).toHaveLength(10);
    expect(violationsOf({})).toEqual([]);
    expect(violationsOf(null)).toEqual([]);
  });
});
