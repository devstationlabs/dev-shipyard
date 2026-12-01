import { describe, expect, test } from "bun:test";
import { labelRegistryAddress, projectRegistryAddress } from "@/lib/contracts";
import { qieMainnet, qieTestnet } from "@/lib/chains";
import { devStationContract, explainDevStationCall } from "./devstation-contracts";

describe("DevStation's own contracts on the approval screen", () => {
  test("named on the chain they are on, whatever the address casing", () => {
    const reg = projectRegistryAddress(qieTestnet.id);
    expect(devStationContract(reg.toUpperCase().replace("0X", "0x"), qieTestnet.id)?.name).toBe(
      "DevStation Project Registry",
    );
    expect(devStationContract(labelRegistryAddress(qieMainnet.id), qieMainnet.id)?.name).toBe(
      "DevStation Label Registry",
    );
  });

  test("the same address on the other chain is not claimed as DevStation's", () => {
    const testnetReg = projectRegistryAddress(qieTestnet.id);
    expect(devStationContract(testnetReg, qieMainnet.id)).toBeNull();
  });

  test("explains the post-deploy steps as optional, and nothing for unknown contracts", () => {
    const reg = projectRegistryAddress(qieTestnet.id);
    expect(explainDevStationCall(reg, qieTestnet.id, "recordDeployment")).toMatch(/Optional/);
    expect(
      explainDevStationCall(
        "0x00000000000000000000000000000000000000aa",
        qieTestnet.id,
        "recordDeployment",
      ),
    ).toBeNull();
  });
});
