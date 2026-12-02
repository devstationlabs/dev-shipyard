import { describe, expect, test } from "bun:test";
import { encodeFunctionData, toFunctionSelector } from "viem";
import { contractLabelRegistryAbi } from "@/lib/abis/contractLabelRegistry";
import {
  APPROVE_LABEL_SELECTOR,
  SUBMIT_LABEL_SELECTOR,
  labelRevertMessage,
  replayLabelTxs,
  type LabelTx,
} from "./registry-state";

const REG = "0x177294293e6e785a83e036a95de1697e3cc04748";
const C = "0x00000000000000000000000000000000000000c1";
const DEPLOYER = "0x598d38471923034972fabf42d8eabc60ae32ebfd";
const ALICE = "0x000000000000000000000000000000000000a11c";
const MALLORY = "0x00000000000000000000000000000000000bad00";

function submit(
  from: string,
  name: string,
  auto: boolean,
  ts: number,
  ok = true,
  address = C,
): LabelTx {
  return {
    from,
    to: REG,
    isError: ok ? "0" : "1",
    timeStamp: String(ts),
    input: encodeFunctionData({
      abi: contractLabelRegistryAbi,
      functionName: "submitLabel",
      args: [address as `0x${string}`, name, "DeFi", "about", auto],
    }),
  };
}

function approve(from: string, ts: number, ok = true): LabelTx {
  return {
    from,
    to: REG,
    isError: ok ? "0" : "1",
    timeStamp: String(ts),
    input: encodeFunctionData({
      abi: contractLabelRegistryAbi,
      functionName: "approveLabel",
      args: [C as `0x${string}`],
    }),
  };
}

const v1 = { enforcesAutoLabeler: false, trusted: new Set([DEPLOYER]) };
const v2 = { enforcesAutoLabeler: true, trusted: new Set<string>() };

describe("replayLabelTxs", () => {
  test("selectors match the ABI", () => {
    expect(SUBMIT_LABEL_SELECTOR).toBe(
      toFunctionSelector("submitLabel(address,string,string,string,bool)"),
    );
    expect(APPROVE_LABEL_SELECTOR).toBe(toFunctionSelector("approveLabel(address)"));
  });

  test("the last successful write wins, as on chain", () => {
    const labels = replayLabelTxs(
      [submit(ALICE, "Alice's vault", false, 1), submit(MALLORY, "Renamed", false, 2)],
      REG,
      v1,
    );
    expect(labels).toHaveLength(1);
    expect(labels[0].name).toBe("Renamed");
    expect(labels[0].approved).toBe(false);
  });

  test("a reverted write changes nothing (no deployer override the chain refused)", () => {
    const labels = replayLabelTxs(
      [submit(ALICE, "Original", false, 1), submit(MALLORY, "Hijack", false, 2, false)],
      REG,
      v2,
    );
    expect(labels[0].name).toBe("Original");
  });

  test("v1: a self-claimed autoLabeled flag is not approval", () => {
    const [l] = replayLabelTxs([submit(MALLORY, "QIEDEX Router", true, 1)], REG, v1);
    expect(l.autoLabeled).toBe(true);
    expect(l.approved).toBe(false);
  });

  test("v1: a trusted wallet's auto-label is approved", () => {
    const [l] = replayLabelTxs([submit(DEPLOYER, "Proof", true, 1)], REG, v1);
    expect(l.approved).toBe(true);
  });

  test("v2: autoLabeled is enforced on chain, so a landed one is approved", () => {
    const [l] = replayLabelTxs([submit(DEPLOYER, "Proof", true, 1)], REG, v2);
    expect(l.approved).toBe(true);
  });

  test("approveLabel approves; a later community overwrite clears it", () => {
    const approved = replayLabelTxs([submit(ALICE, "A", false, 1), approve(DEPLOYER, 2)], REG, v1);
    expect(approved[0].approved).toBe(true);
    const cleared = replayLabelTxs(
      [submit(ALICE, "A", false, 1), approve(DEPLOYER, 2), submit(ALICE, "B", false, 3)],
      REG,
      v1,
    );
    expect(cleared[0].approved).toBe(false);
  });

  test("ignores other contracts and other functions", () => {
    const other = {
      ...submit(ALICE, "X", false, 1),
      to: "0x0000000000000000000000000000000000000001",
    };
    expect(replayLabelTxs([other], REG, v1)).toHaveLength(0);
  });
});

describe("labelRevertMessage", () => {
  test("explains a label owned by someone else", () => {
    const msg = labelRevertMessage({
      shortMessage:
        'The contract function "submitLabel" reverted with the following reason:\nNot authorized to update this label',
    });
    expect(msg).toContain("already has a label from another wallet");
    expect(msg).toContain("Nothing was sent");
  });
  test("explains the auto-label restriction", () => {
    expect(labelRevertMessage({ message: "Not authorized to auto-label" })).toContain(
      "pre-approved",
    );
  });
  test("falls back to the first line", () => {
    expect(labelRevertMessage(new Error("execution reverted\nlots of detail"))).toContain(
      "execution reverted",
    );
  });
});
