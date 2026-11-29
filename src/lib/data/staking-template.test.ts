import { describe, expect, it } from "bun:test";
import type { Abi } from "viem";
import { runSuite } from "@/lib/testing/runner";
import { testSuite } from "@/lib/testing/types";
import { TEMPLATES } from "./templates";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const solc = require("solc");

// The audit's attack on the old SimpleStaking: with the same token for stake
// and reward, an early staker's "rewards" were paid out of everyone else's
// deposits. These run the real template source in an EVM.

function compileOne(name: string, source: string) {
  const out = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: "Solidity",
        sources: { [`${name}.sol`]: { content: source } },
        settings: {
          evmVersion: "shanghai",
          outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
        },
      }),
    ),
  );
  const errors = (out.errors ?? []).filter((e: { severity: string }) => e.severity === "error");
  return {
    out,
    errors: errors.map((e: { formattedMessage: string }) => e.formattedMessage) as string[],
  };
}

const compileHelper = async (source: string) => {
  const { out, errors } = compileOne("Helper", source);
  const contracts: Record<string, { abi: unknown[]; bytecode: `0x${string}` }> = {};
  for (const file of Object.values(out.contracts ?? {}) as Record<string, never>[]) {
    for (const [n, c] of Object.entries(file)) {
      const art = c as { abi: unknown[]; evm: { bytecode: { object: string } } };
      contracts[n] = { abi: art.abi, bytecode: `0x${art.evm.bytecode.object}` };
    }
  }
  return { contracts, errors };
};

// No allowance check: the test is about where reward money comes from.
const TOKEN = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;
contract T {
  mapping(address => uint256) public balanceOf;
  constructor(address to, uint256 amount) { balanceOf[to] = amount; }
  function transfer(address t, uint256 a) external returns (bool) {
    require(balanceOf[msg.sender] >= a, "bal"); balanceOf[msg.sender] -= a; balanceOf[t] += a; return true; }
  function transferFrom(address f, address t, uint256 a) external returns (bool) {
    require(balanceOf[f] >= a, "bal"); balanceOf[f] -= a; balanceOf[t] += a; return true; }
}`;

const template = TEMPLATES.find((t) => t.id === "simple-staking")!;
const compiled = compileOne("SimpleStaking", template.solidity);
const art = compiled.out.contracts?.["SimpleStaking.sol"]?.SimpleStaking;

describe("SimpleStaking template", () => {
  it("compiles", () => {
    expect(compiled.errors).toEqual([]);
    expect(art).toBeDefined();
  });

  it("never pays rewards out of stakers' principal, even with one token for both", async () => {
    const suite = testSuite.parse({
      deploy: [{ as: "$TOKEN", solidity: TOKEN, args: ["$OWNER", "1000000"] }],
      deployArgs: ["$TOKEN", "$TOKEN", "10", "$OWNER"],
      tests: [
        { name: "stake", call: "stake", args: ["1000"], expect: { emits: "Staked" } },
        {
          name: "rewards accrue",
          call: "earned",
          args: ["$OWNER"],
          warpSeconds: 120,
          expect: { reverts: false },
        },
        // The old contract paid this from the 1000 staked tokens.
        {
          name: "nothing funded, nothing paid",
          call: "claimReward",
          expect: { reverts: "RESERVE_EMPTY" },
        },
        {
          name: "principal is intact",
          call: "withdraw",
          args: ["1000"],
          expect: { emits: "Withdrawn" },
        },
        {
          name: "fund the reserve",
          call: "fundRewards",
          args: ["50"],
          expect: { emits: "RewardsFunded" },
        },
        { name: "funded rewards pay out", call: "claimReward", expect: { emits: "RewardPaid" } },
        {
          name: "reserve paid down, never negative",
          call: "rewardReserve",
          expect: { equals: "0" },
        },
      ],
    });
    const result = await runSuite({
      abi: art.abi as Abi,
      bytecode: `0x${art.evm.bytecode.object}`,
      suite,
      compileHelper,
    });
    expect(result.deployError).toBeUndefined();
    for (const o of result.outcomes)
      expect({ name: o.name, passed: o.passed, detail: o.detail }).toEqual({
        name: o.name,
        passed: true,
        detail: undefined,
      });
  }, 60_000);

  it("lets only the owner end the reward period", async () => {
    const suite = testSuite.parse({
      deploy: [{ as: "$TOKEN", solidity: TOKEN, args: ["$OWNER", "1000000"] }],
      deployArgs: ["$TOKEN", "$TOKEN", "10", "$OWNER"],
      tests: [
        {
          name: "stranger cannot",
          call: "endRewards",
          from: "$OTHER",
          expect: { reverts: "NOT_OWNER" },
        },
        { name: "owner can", call: "endRewards", expect: { emits: "RewardsEnded" } },
      ],
    });
    const result = await runSuite({
      abi: art.abi as Abi,
      bytecode: `0x${art.evm.bytecode.object}`,
      suite,
      compileHelper,
    });
    expect(result.outcomes.every((o) => o.passed)).toBe(true);
  }, 60_000);
});
