import { describe, expect, it } from "bun:test";
import { githubMessage } from "@/routes/api.repo-agent";

describe("errors sent to the browser", () => {
  it("passes GitHub's own short messages through", () => {
    expect(githubMessage(new Error("Reference already exists"), "x")).toBe(
      "Reference already exists",
    );
    expect(githubMessage(new Error("Not Found"), "x")).toBe("Not Found");
  });

  it("replaces network and runtime errors with the fallback", () => {
    const fallback = "Could not open that repo.";
    for (const raw of [
      "fetch failed",
      "connect ECONNREFUSED 10.0.0.4:443",
      "request to https://internal.example/x failed",
      "TypeError: x\n    at foo (/srv/app.js:1:1)",
      "The operation timed out",
      "",
    ]) {
      expect(githubMessage(new Error(raw), fallback)).toBe(fallback);
    }
    expect(githubMessage("not an error", fallback)).toBe(fallback);
  });
});
