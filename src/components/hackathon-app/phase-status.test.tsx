import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { PHASE_LABEL } from "@/lib/hackathons/model";
import { PhaseStatus, type StatusPhase } from "./summit";

// One status badge for every event hero, hosted and featured.

describe("PhaseStatus", () => {
  it("shows each phase's label as a status, live phases with a pulse", () => {
    for (const phase of Object.keys(PHASE_LABEL) as StatusPhase[]) {
      const html = renderToStaticMarkup(
        <PhaseStatus phase={phase} label={PHASE_LABEL[phase]} detail="Deadline 1 Dec" />,
      );
      expect(html).toContain('role="status"');
      expect(html).toContain(PHASE_LABEL[phase]);
      expect(html).toContain("Deadline 1 Dec");
      expect(html.includes("animate-ping")).toBe(phase !== "ended" && phase !== "draft");
    }
  });

  it("is the badge both event pages use", () => {
    const src = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    for (const page of ["../../routes/hackathons.$id.index.tsx", "./FeaturedEvent.tsx"]) {
      const text = src(page);
      expect(text).toContain("<PhaseStatus");
      expect(text).not.toMatch(/function PhaseStatus/);
    }
  });
});
