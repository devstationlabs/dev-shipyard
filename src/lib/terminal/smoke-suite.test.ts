import { describe, expect, it } from "bun:test";
import type { Abi } from "viem";
import { runSuite } from "@/lib/testing/runner";
import { DEPLOY_ONLY, defaultFor, smokeSuite } from "./smoke-suite";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const solc = require("solc");

function compile(src: string, name: string) {
  const out = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: "Solidity",
        sources: { "C.sol": { content: src } },
        settings: {
          evmVersion: "shanghai",
          outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
        },
      }),
    ),
  );
  const c = out.contracts["C.sol"][name];
  return { abi: c.abi as Abi, bytecode: `0x${c.evm.bytecode.object}` as `0x${string}` };
}

const TOKEN = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
contract T {
  string public name; address public owner; uint256 public supply;
  constructor(string memory n, address o, uint256 s) { require(s > 0, "zero"); name = n; owner = o; supply = s; }
  function broken() external pure returns (uint256) { revert("nope"); }
  function set(uint256 v) external { supply = v; }
}`;

describe("terminal test: smoke suite", () => {
  it("defaults per type", () => {
    expect(defaultFor("address")).toBe("$OWNER");
    expect(defaultFor("uint8")).toBe("1");
    expect(defaultFor("bytes32")).toBe(`0x${"00".repeat(32)}`);
    expect(defaultFor("uint256[]")).toEqual([]);
    expect(defaultFor("tuple")).toBeUndefined();
  });

  it("deploys with defaults or given args and calls every no-input read", async () => {
    const { abi, bytecode } = compile(TOKEN, "T");
    const plan = smokeSuite(abi as unknown[], ["Demo"]);
    expect(plan.args).toEqual(["Demo", "$OWNER", "1"]);
    expect(plan.suite!.tests.map((t) => t.call).sort()).toEqual([
      "broken",
      "name",
      "owner",
      "supply",
    ]);
    const r = await runSuite({ abi, bytecode, suite: plan.suite! });
    expect(r.deployed).toBe(true);
    const byName = Object.fromEntries(r.outcomes.map((o) => [o.name, o.passed]));
    expect(byName).toEqual({
      "name()": true,
      "owner()": true,
      "supply()": true,
      "broken()": false,
    });
  }, 60_000);

  it("a constructor that reverts is reported as a failed deploy", async () => {
    const { abi, bytecode } = compile(TOKEN, "T");
    const r = await runSuite({
      abi,
      bytecode,
      suite: smokeSuite(abi as unknown[], ["x", "$OWNER", "0"]).suite!,
    });
    expect(r.deployed).toBe(false);
    expect(r.deployError).toMatch(/zero/);
  }, 60_000);

  it("contracts with no reads still get a deploy check", () => {
    const plan = smokeSuite(
      [{ type: "function", name: "go", inputs: [], stateMutability: "nonpayable" }],
      [],
    );
    expect(plan.suite!.tests[0].call).toBe(DEPLOY_ONLY);
    expect(
      smokeSuite([{ type: "constructor", inputs: [{ name: "t", type: "tuple" }] }], []).error,
    ).toMatch(/no default/);
  });
});
