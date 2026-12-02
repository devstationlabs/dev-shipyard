import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mcopyOffsets } from "./evm-opcodes";

// Every artifact DevStation would deploy must run on QIE, which has no MCOPY
// (see evm-opcodes.ts).

describe("compiled contracts run on QIE", () => {
  it("finds an MCOPY instruction but not one hidden in push data", () => {
    expect(mcopyOffsets("0x60005e")).toEqual([2]);
    expect(mcopyOffsets("0x605e00")).toEqual([]);
  });

  const dir = "contracts/out";
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    it(`${file} uses no MCOPY`, () => {
      const artifact = JSON.parse(readFileSync(join(dir, file), "utf8")) as { bytecode?: string };
      expect(artifact.bytecode).toBeTruthy();
      expect(mcopyOffsets(artifact.bytecode!)).toEqual([]);
    });
  }

  it("scripts/compile.ts targets shanghai", () => {
    expect(readFileSync("scripts/compile.ts", "utf8")).toMatch(/evmVersion:\s*"shanghai"/);
  });
});
