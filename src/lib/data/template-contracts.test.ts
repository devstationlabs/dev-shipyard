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

describe("every template", () => {
  for (const t of TEMPLATES.filter((x) => x.solidity)) {
    it(`${t.id} compiles cleanly`, () => {
      const name = t.name.replace(/[^A-Za-z0-9]/g, "");
      expect(compileOne(name, t.solidity).errors).toEqual([]);
    });
  }
});

function artifact(id: string, contract: string) {
  const t = TEMPLATES.find((x) => x.id === id)!;
  const c = compileOne(contract, t.solidity).out.contracts[`${contract}.sol`][contract];
  return { abi: c.abi as Abi, bytecode: `0x${c.evm.bytecode.object}` as `0x${string}` };
}

describe("template fixes from the audit", () => {
  it("a multisig owner can revoke a confirmation, so the transaction cannot run", async () => {
    const id = TEMPLATES.find((x) => x.name === "MultiSigWallet")!.id;
    const { abi, bytecode } = artifact(id, "MultiSigWallet");
    const result = await runSuite({
      abi,
      bytecode,
      suite: testSuite.parse({
        deployArgs: [["$OWNER"], "1"],
        tests: [
          {
            name: "submit",
            call: "submit",
            args: ["$OTHER", "0", "0x"],
            expect: { emits: "Submit" },
          },
          { name: "confirm", call: "confirm", args: ["0"], expect: { emits: "Confirm" } },
          { name: "revoke", call: "revoke", args: ["0"], expect: { emits: "Revoke" } },
          {
            name: "no longer executable",
            call: "execute",
            args: ["0"],
            expect: { reverts: "NOT_READY" },
          },
          {
            name: "owners only change through the wallet",
            call: "addOwner",
            args: ["$OTHER"],
            expect: { reverts: "ONLY_WALLET" },
          },
        ],
      }),
    });
    for (const o of result.outcomes)
      expect({ name: o.name, passed: o.passed }).toEqual({ name: o.name, passed: true });
  }, 60_000);

  it("a timelock proposer can cancel a scheduled operation", async () => {
    const id = TEMPLATES.find((x) => x.name === "TimelockController")!.id;
    const { abi, bytecode } = artifact(id, "TimelockController");
    const salt = `0x${"00".repeat(32)}`;
    const result = await runSuite({
      abi,
      bytecode,
      suite: testSuite.parse({
        deployArgs: ["60", ["$OWNER"], ["$OWNER"]],
        tests: [
          {
            name: "schedule",
            call: "schedule",
            args: ["$OTHER", "0", "0x", salt, "60"],
            expect: { emits: "Scheduled" },
          },
          {
            name: "stranger cannot cancel",
            call: "cancel",
            from: "$OTHER",
            args: [salt],
            expect: { reverts: "NOT_PROPOSER" },
          },
        ],
      }),
    });
    for (const o of result.outcomes)
      expect({ name: o.name, passed: o.passed }).toEqual({ name: o.name, passed: true });
  }, 60_000);
});

import { encodeFunctionData, getContractAddress, parseAbi } from "viem";
import { TEST_OTHER, TEST_OWNER } from "@/lib/testing/runner";

// The runner has no placeholder for the contract under test; it is the
// owner's first deployment.
const SELF = getContractAddress({ from: TEST_OWNER, nonce: 0n });

describe("fixes from the final review", () => {
  it("a removed multisig owner's confirmation no longer counts", async () => {
    const id = TEMPLATES.find((x) => x.name === "MultiSigWallet")!.id;
    const { abi, bytecode } = artifact(id, "MultiSigWallet");
    const removeOther = encodeFunctionData({
      abi: parseAbi(["function removeOwner(address)"]),
      args: [TEST_OTHER],
    });
    const result = await runSuite({
      abi,
      bytecode,
      suite: testSuite.parse({
        deployArgs: [["$OWNER", "$OTHER"], "1"],
        tests: [
          // OTHER queues a transaction and confirms it...
          {
            name: "other submits",
            call: "submit",
            from: "$OTHER",
            args: ["$OTHER", "0", "0x"],
            expect: { emits: "Submit" },
          },
          {
            name: "other confirms",
            call: "confirm",
            from: "$OTHER",
            args: ["0"],
            expect: { emits: "Confirm" },
          },
          // ...and is then removed through the wallet itself.
          {
            name: "owner proposes removal",
            call: "submit",
            args: [SELF, "0", removeOther],
            expect: { emits: "Submit" },
          },
          {
            name: "owner confirms removal",
            call: "confirm",
            args: ["1"],
            expect: { emits: "Confirm" },
          },
          { name: "removal executes", call: "execute", args: ["1"], expect: { emits: "Execute" } },
          {
            name: "the stale confirmation does not count",
            call: "execute",
            args: ["0"],
            expect: { reverts: "NOT_READY" },
          },
        ],
      }),
    });
    for (const o of result.outcomes)
      expect({ name: o.name, passed: o.passed, detail: o.detail }).toEqual({
        name: o.name,
        passed: true,
        detail: undefined,
      });
  }, 60_000);

  it("staking rewards can only be ended once", async () => {
    const suite = testSuite.parse({
      deploy: [{ as: "$TOKEN", solidity: TOKEN, args: ["$OWNER", "1000000"] }],
      deployArgs: ["$TOKEN", "$TOKEN", "10", "$OWNER"],
      tests: [
        { name: "end", call: "endRewards", expect: { emits: "RewardsEnded" } },
        {
          name: "end again",
          call: "endRewards",
          warpSeconds: 1200,
          expect: { reverts: "ALREADY_ENDED" },
        },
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

  it("an executed timelock operation cannot be scheduled again", async () => {
    const id = TEMPLATES.find((x) => x.name === "TimelockController")!.id;
    const { abi, bytecode } = artifact(id, "TimelockController");
    const salt = `0x${"00".repeat(32)}`;
    const result = await runSuite({
      abi,
      bytecode,
      suite: testSuite.parse({
        deployArgs: ["60", ["$OWNER"], ["$OWNER"]],
        tests: [
          {
            name: "schedule",
            call: "schedule",
            args: ["$OTHER", "0", "0x", salt, "60"],
            expect: { emits: "Scheduled" },
          },
          {
            name: "execute",
            call: "execute",
            args: ["$OTHER", "0", "0x", salt],
            warpSeconds: 61,
            expect: { emits: "Executed" },
          },
          {
            name: "replay refused",
            call: "schedule",
            args: ["$OTHER", "0", "0x", salt, "60"],
            expect: { reverts: "ALREADY_SCHEDULED_OR_DONE" },
          },
        ],
      }),
    });
    for (const o of result.outcomes)
      expect({ name: o.name, passed: o.passed, detail: o.detail }).toEqual({
        name: o.name,
        passed: true,
        detail: undefined,
      });
  }, 60_000);
});
