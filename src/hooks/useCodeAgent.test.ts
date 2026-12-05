import { describe, expect, it } from "bun:test";
import { settleInterrupted, type TimelineItem } from "./useCodeAgent";

describe("a saved agent run read back after a reload", () => {
  it("stops steps that were mid-way, but keeps a sent deploy for the tracker", () => {
    const hash = `0x${"a".repeat(64)}` as const;
    const timeline: TimelineItem[] = [
      { type: "user", text: "make a token" },
      { type: "tool", step: { kind: "compile", status: "ok", title: "Compiled" } },
      { type: "tool", step: { kind: "test", status: "running", title: "Running tests…" } },
      {
        type: "tool",
        step: { kind: "deploy", status: "running", title: "Deploying T… confirming", txHash: hash },
      },
      { type: "tool", step: { kind: "deploy", status: "running", title: "Deploying to QIE…" } },
    ];
    const out = settleInterrupted(timeline);
    const steps = out.flatMap((it) => (it.type === "tool" ? [it.step] : []));
    expect(steps.map((s) => s.status)).toEqual(["ok", "error", "running", "error"]);
    expect(steps[1].detail).toContain("reloaded");
  });
});
