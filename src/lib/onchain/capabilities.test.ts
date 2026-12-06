import { describe, expect, test } from "bun:test";
import { toFunctionSelector, type AbiFunction } from "viem";
import deployed from "./deployed-selectors.json";
import { APP_CALLS, appMayCall, chainCapabilities, type DeployedContract } from "./capabilities";
import { devStationMarketplaceAbi } from "@/lib/abis/devStationMarketplace";
import { contractLabelRegistryAbi } from "@/lib/abis/contractLabelRegistry";
import { projectRegistryAbi } from "@/lib/abis/projectRegistry";
import { templateRegistryAbi } from "@/lib/abis/templateRegistry";
import {
  labelRegistryAddress,
  marketplaceAddress,
  projectRegistryAddress,
  templateRegistryAddress,
} from "@/lib/contracts";
import { explainDevStationCall } from "@/lib/devstation-contracts";

type Recorded = { address: string; present: string[]; missing: string[] };
const contracts = deployed.contracts as Record<DeployedContract, Record<string, Recorded>>;
const CHAINS = [1990, 1983];

const ABIS = {
  marketplace: devStationMarketplaceAbi,
  labelRegistry: contractLabelRegistryAbi,
  projectRegistry: projectRegistryAbi,
  templateRegistry: templateRegistryAbi,
} as const;

const ADDRESSES: Record<DeployedContract, (chainId: number) => string> = {
  marketplace: marketplaceAddress,
  labelRegistry: labelRegistryAddress,
  projectRegistry: projectRegistryAddress,
  templateRegistry: templateRegistryAddress,
};

describe("deployed selectors fixture", () => {
  test("was recorded from the addresses the app uses", () => {
    for (const name of Object.keys(contracts) as DeployedContract[]) {
      for (const chainId of CHAINS) {
        const app = ADDRESSES[name](chainId);
        // Testnet's TemplateRegistry is unset in the app: the fixture records
        // the mainnet address there, which has no code on testnet.
        if (!app) continue;
        expect(contracts[name][String(chainId)].address.toLowerCase()).toBe(app.toLowerCase());
      }
    }
  });
});

describe("every call the app makes exists on the deployed contract", () => {
  for (const name of Object.keys(APP_CALLS) as DeployedContract[]) {
    for (const chainId of CHAINS) {
      test(`${name} on ${chainId}`, () => {
        const present = new Set(contracts[name][String(chainId)].present);
        for (const call of APP_CALLS[name]) {
          if (!appMayCall(name, chainId, call.sig)) continue;
          if (name === "templateRegistry" && !chainCapabilities(chainId).templateRegistry.deployed)
            continue;
          expect({ call: call.sig, present: present.has(call.sig) }).toEqual({
            call: call.sig,
            present: true,
          });
        }
      });
    }
  }

  test("each signature is a function of the app's ABI (selectors line up)", () => {
    for (const name of Object.keys(APP_CALLS) as DeployedContract[]) {
      const sigs = new Set(
        (ABIS[name] as readonly { type: string }[])
          .filter((x): x is AbiFunction => x.type === "function")
          .map((f) => toFunctionSelector(f)),
      );
      for (const call of APP_CALLS[name]) {
        expect({ call: call.sig, inAbi: sigs.has(toFunctionSelector(call.sig)) }).toEqual({
          call: call.sig,
          inAbi: true,
        });
      }
    }
  });
});

describe("the capability map matches the deployed code", () => {
  const has = (name: DeployedContract, chainId: number, sig: string) =>
    contracts[name][String(chainId)].present.includes(sig);

  for (const chainId of CHAINS) {
    test(`chain ${chainId}`, () => {
      const c = chainCapabilities(chainId);
      expect(c.marketplace.hasMaxPrice).toBe(
        has("marketplace", chainId, "buyWithMaxPrice(uint256,uint256)") &&
          has("marketplace", chainId, "recordDeployWithMaxPrice(uint256,uint256)") &&
          has("marketplace", chainId, "featureWithMaxPrice(uint256,uint256,uint256)"),
      );
      expect(c.marketplace.hasWithdrawTo).toBe(
        has("marketplace", chainId, "withdrawTo(address,address)"),
      );
      expect(c.labelRegistry.hasAutoLabeler).toBe(has("labelRegistry", chainId, "autoLabeler()"));
      expect(c.labelRegistry.hasLabelPage).toBe(
        has("labelRegistry", chainId, "getLabeledContractsPage(uint256,uint256)"),
      );
      expect(c.labelRegistry.hasOwnershipTransfer).toBe(
        has("labelRegistry", chainId, "acceptOwnership()"),
      );
      expect(c.templateRegistry.deployed).toBe(
        has("templateRegistry", chainId, "listSummaries(uint256,uint256)"),
      );
    });
  }

  test("hasLabelPage is on both QIE networks and nowhere else", () => {
    expect(chainCapabilities(1990).labelRegistry.hasLabelPage).toBe(true);
    expect(chainCapabilities(1983).labelRegistry.hasLabelPage).toBe(true);
    expect(chainCapabilities(1).labelRegistry.hasLabelPage).toBe(false);
  });
});

describe("the review screen never explains a function the contract lacks", () => {
  test("withdrawTo and the max-price variants are explained exactly where deployed", () => {
    for (const chainId of CHAINS) {
      const market = marketplaceAddress(chainId);
      const caps = chainCapabilities(chainId).marketplace;
      for (const [fn, present] of [
        ["withdrawTo", caps.hasWithdrawTo],
        ["buyWithMaxPrice", caps.hasMaxPrice],
        ["recordDeployWithMaxPrice", caps.hasMaxPrice],
        ["featureWithMaxPrice", caps.hasMaxPrice],
      ] as const) {
        const explained = explainDevStationCall(market, chainId, fn);
        if (present) expect(explained).not.toBeNull();
        else expect(explained).toBeNull();
      }
      expect(explainDevStationCall(market, chainId, "buy")).not.toBeNull();
    }
  });
});
