import { describe, expect, test } from "bun:test";
import {
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  HttpRequestError,
  parseAbi,
  RpcRequestError,
} from "viem";
import { isContractRevert } from "./listing-files";

// viem wraps a contract revert AND an unreachable RPC in the same
// ContractFunctionExecutionError. Only the revert means "no such listing";
// the other must surface as "the network could not be reached", or a creator
// is told the listing they just paid to publish does not exist.

const abi = parseAbi(["function getListing(uint256) view returns (uint256)"]);
const wrap = (cause: Error) =>
  new ContractFunctionExecutionError(cause as never, {
    abi,
    functionName: "getListing",
    args: [1n],
  });

describe("isContractRevert", () => {
  test("a revert from the contract is 'no such listing'", () => {
    const revert = new ContractFunctionRevertedError({
      abi,
      functionName: "getListing",
      message: "No such listing",
    });
    expect(isContractRevert(wrap(revert))).toBe(true);
  });

  test("a node's own -32000 'execution reverted' answer is a revert too", () => {
    const raw = new RpcRequestError({
      body: {},
      url: "https://rpc.example",
      error: { code: -32000, message: "execution reverted: No such listing" },
    });
    expect(isContractRevert(wrap(raw))).toBe(true);
  });

  test("an unreachable RPC is not", () => {
    const down = new HttpRequestError({ url: "https://rpc.example", status: 502 });
    expect(isContractRevert(wrap(down))).toBe(false);
    expect(isContractRevert(new Error("fetch failed"))).toBe(false);
  });
});
