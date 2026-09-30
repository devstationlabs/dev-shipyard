import { expect, it } from "bun:test";
import { encodeAbiParameters, encodeEventTopics, parseAbi, type Log } from "viem";
import { decodeDeploymentLogs } from "./deployment-details.server";

it("decodes recorded contract events and keeps unrelated logs raw", () => {
  const abi = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);
  const from = "0x1111111111111111111111111111111111111111";
  const to = "0x2222222222222222222222222222222222222222";
  const contract = "0x3333333333333333333333333333333333333333";
  const log = {
    address: contract,
    topics: encodeEventTopics({ abi, eventName: "Transfer", args: { from, to } }),
    data: encodeAbiParameters([{ type: "uint256" }], [25n]),
  } as unknown as Log;
  const decoded = decodeDeploymentLogs([log], abi, contract);
  expect(decoded[0].event).toBe("Transfer");
  expect(decoded[0].args).toEqual({ from, to, value: "25" });
  const other = decodeDeploymentLogs([log], abi, "0x4444444444444444444444444444444444444444");
  expect(other[0].event).toBeUndefined();
  expect(other[0].topics).toEqual(log.topics);
});
