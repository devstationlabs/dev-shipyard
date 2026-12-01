import { describe, expect, it } from "bun:test";
import { TUTORIALS } from "./content";
import { allPass, checkCompile, type CompiledLike } from "./check";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const solc = require("solc");

// Every lesson must be passable: each step's solution compiles (as DevStation
// compiles, for shanghai) and passes that step's own check.

const cache = new Map<string, CompiledLike>();
function compile(source: string): CompiledLike {
  const hit = cache.get(source);
  if (hit) return hit;
  const out = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: "Solidity",
        sources: { "Lesson.sol": { content: source } },
        settings: { evmVersion: "shanghai", outputSelection: { "*": { "*": ["abi"] } } },
      }),
    ),
  );
  const errors = (out.errors ?? []).filter((e: { severity: string }) => e.severity === "error");
  const result: CompiledLike = {
    status: errors.length ? "error" : "success",
    contracts: (out.contracts?.["Lesson.sol"] ?? {}) as CompiledLike["contracts"],
    errors,
  };
  cache.set(source, result);
  return result;
}

describe("tutorials", () => {
  for (const t of TUTORIALS) {
    it(`${t.title}: every step's solution passes its own check`, () => {
      expect(t.steps.length).toBeGreaterThan(0);
      expect(t.steps[0].starter, "first step needs starter code").toBeTruthy();
      for (const s of t.steps) {
        const items = checkCompile(s.check, compile(s.solution));
        expect({ step: s.id, items, pass: allPass(items) }).toMatchObject({
          step: s.id,
          pass: true,
        });
        expect(s.quiz.answer).toBeGreaterThanOrEqual(0);
        expect(s.quiz.answer).toBeLessThan(s.quiz.options.length);
      }
      // A lesson ends on chain.
      expect(t.steps[t.steps.length - 1].check.kind).toBe("deploy");
    });

    it(`${t.title}: the starter does not already pass the next step`, () => {
      // Otherwise step 2 would complete before the learner did anything.
      const next = t.steps[1];
      if (!next || next.check.kind !== "compile") return;
      expect(allPass(checkCompile(next.check, compile(t.steps[0].starter!)))).toBe(false);
    });
  }

  it("ids are unique", () => {
    expect(new Set(TUTORIALS.map((t) => t.id)).size).toBe(TUTORIALS.length);
  });
});
