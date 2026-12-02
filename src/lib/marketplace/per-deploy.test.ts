import { describe, expect, it } from "bun:test";
import type { CompileOutput } from "../compiler";
import { perDeployCompileProblem, solcVersionForPragma } from "./per-deploy";

const out = (patch: Partial<CompileOutput>): CompileOutput => ({
  status: "success",
  contracts: {},
  errors: [],
  warnings: [],
  resolvedImports: [],
  importErrors: [],
  standardJsonInput: "",
  timeMs: 0,
  ...patch,
});
const contract = (bytecode: `0x${string}`) => ({
  abi: [],
  bytecode,
  deployedBytecode: bytecode,
  qualifiedName: "T.sol:T",
});

describe("per-deploy templates", () => {
  it("checks with the default compiler when the pragma allows it", () => {
    expect(solcVersionForPragma("pragma solidity ^0.8.20;")).toBe("0.8.20");
    expect(solcVersionForPragma("pragma solidity >=0.8.0;")).toBe("0.8.20");
    expect(solcVersionForPragma("pragma solidity 0.8.19;")).toBe("0.8.19");
    expect(solcVersionForPragma("pragma solidity ^0.8.24;")).toBe("0.8.24");
    expect(solcVersionForPragma("contract A {}")).toBeNull();
  });

  it("a template that does not compile is not charged for", () => {
    const failed = out({
      status: "error",
      errors: [
        {
          severity: "error",
          message: "Undeclared identifier.",
          formattedMessage: "DeclarationError: Undeclared identifier.\n --> T.sol:3:5",
        },
      ],
    });
    expect(perDeployCompileProblem(failed)).toBe(
      "This template does not compile: DeclarationError: Undeclared identifier. Nothing was charged.",
    );
    expect(perDeployCompileProblem(out({ contracts: { I: contract("0x") } }))).toContain(
      "no deployable contract",
    );
    expect(perDeployCompileProblem(out({ contracts: { T: contract("0x6080") } }))).toBeNull();
  });
});
