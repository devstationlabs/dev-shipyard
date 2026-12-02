// What DevStation's DEPLOYED contracts can do, per chain.
//
// The app's ABIs are generated from contracts/*.sol, which has moved on since
// the contracts were deployed, and the deployed versions differ between QIE
// Mainnet and QIE Testnet. Calling a function the deployed bytecode does not
// have reverts (and costs the person gas). So every call the app makes is
// gated here, and src/lib/onchain/capabilities.test.ts pins this map, and the
// calls the app makes, against src/lib/onchain/deployed-selectors.json: the
// selectors read from each contract's code with eth_getCode (re-record with
// `bun run scripts/record-deployed-selectors.ts`).
//
// As deployed (recorded 2 Dec 2026):
//   Marketplace, both chains: no buyWithMaxPrice, recordDeployWithMaxPrice,
//     featureWithMaxPrice or withdrawTo.
//   ContractLabelRegistry, Mainnet: v2. autoLabeler, setAutoLabeler and
//     getLabeledContractsPage; no two-step ownership, no MAX_* byte caps.
//     getLabel/batchGetLabels answer.
//   ContractLabelRegistry, Testnet: v1. No autoLabeler, setAutoLabeler or
//     getLabeledContractsPage; anyone may submit autoLabeled=true and anyone
//     may overwrite any label. Its string-returning views (getLabel,
//     getLabelName, batchGetLabels) revert: the bytecode uses MCOPY, which
//     QIE's EVM lacks.
//   ProjectRegistry: both chains answer the same four functions (different
//     builds; the testnet one also uses MCOPY in its string views).
//   TemplateRegistry: Mainnet only. Testnet has no code at the address.

import { qieMainnet, qieTestnet } from "@/lib/chains";

export interface ChainCapabilities {
  marketplace: {
    /** buyWithMaxPrice / recordDeployWithMaxPrice / featureWithMaxPrice. */
    hasMaxPrice: boolean;
    /** withdrawTo(currency, to). */
    hasWithdrawTo: boolean;
  };
  labelRegistry: {
    version: 1 | 2;
    /** autoLabeler() and the access control behind autoLabeled=true. */
    hasAutoLabeler: boolean;
    /** getLabeledContractsPage(offset, limit). */
    hasLabelPage: boolean;
    /** getLabel/batchGetLabels return instead of reverting. */
    readsLabelStrings: boolean;
    /** transferOwnership / acceptOwnership. */
    hasOwnershipTransfer: boolean;
  };
  templateRegistry: {
    deployed: boolean;
  };
}

const NONE: ChainCapabilities = {
  marketplace: { hasMaxPrice: false, hasWithdrawTo: false },
  labelRegistry: {
    version: 1,
    hasAutoLabeler: false,
    hasLabelPage: false,
    readsLabelStrings: false,
    hasOwnershipTransfer: false,
  },
  templateRegistry: { deployed: false },
};

const CAPABILITIES: Record<number, ChainCapabilities> = {
  [qieMainnet.id]: {
    marketplace: { hasMaxPrice: false, hasWithdrawTo: false },
    labelRegistry: {
      version: 2,
      hasAutoLabeler: true,
      hasLabelPage: true,
      readsLabelStrings: true,
      hasOwnershipTransfer: false,
    },
    templateRegistry: { deployed: true },
  },
  [qieTestnet.id]: {
    marketplace: { hasMaxPrice: false, hasWithdrawTo: false },
    labelRegistry: {
      version: 1,
      hasAutoLabeler: false,
      hasLabelPage: false,
      readsLabelStrings: false,
      hasOwnershipTransfer: false,
    },
    templateRegistry: { deployed: false },
  },
};

/** What the default deployments on this chain support. Unknown chains
 *  support nothing. */
export function chainCapabilities(chainId: number): ChainCapabilities {
  return CAPABILITIES[chainId] ?? NONE;
}

export type DeployedContract =
  | "marketplace"
  | "labelRegistry"
  | "projectRegistry"
  | "templateRegistry";

/**
 * Every function the app calls on DevStation's own contracts, by signature,
 * and on which chains it may call it. `when` is the capability that gates the
 * call; a call without one is made on every chain where the contract is
 * deployed. Kept next to the map so a new call is added in one place, and the
 * test fails if it names a function the deployed contract does not have.
 */
export const APP_CALLS: Record<
  DeployedContract,
  Array<{ sig: string; when?: (c: ChainCapabilities) => boolean }>
> = {
  marketplace: [
    { sig: "listSummaries(uint256,uint256)" },
    { sig: "getListing(uint256)" },
    { sig: "purchasesOf(address)" },
    { sig: "listingsByCreator(address)" },
    { sig: "hasAccess(uint256,address)" },
    { sig: "pending(address,address)" },
    { sig: "featuredPricePerDay(uint8)" },
    { sig: "owner()" },
    { sig: "treasury()" },
    { sig: "buy(uint256)" },
    { sig: "recordDeploy(uint256)" },
    { sig: "tip(uint256,uint256)" },
    { sig: "feature(uint256,uint256)" },
    { sig: "publish(uint8,uint8,uint8,uint96,string,string,string,bytes32)" },
    { sig: "update(uint256,uint96,bool,string)" },
    { sig: "updateContent(uint256,bytes32)" },
    { sig: "withdraw(address)" },
    { sig: "buyWithMaxPrice(uint256,uint256)", when: (c) => c.marketplace.hasMaxPrice },
    {
      sig: "recordDeployWithMaxPrice(uint256,uint256)",
      when: (c) => c.marketplace.hasMaxPrice,
    },
    {
      sig: "featureWithMaxPrice(uint256,uint256,uint256)",
      when: (c) => c.marketplace.hasMaxPrice,
    },
    { sig: "withdrawTo(address,address)", when: (c) => c.marketplace.hasWithdrawTo },
  ],
  labelRegistry: [
    { sig: "submitLabel(address,string,string,string,bool)" },
    { sig: "totalLabels()" },
    { sig: "getLabeledContractsPage(uint256,uint256)", when: (c) => c.labelRegistry.hasLabelPage },
    { sig: "getLabel(address)", when: (c) => c.labelRegistry.readsLabelStrings },
    { sig: "autoLabeler()", when: (c) => c.labelRegistry.hasAutoLabeler },
  ],
  projectRegistry: [
    { sig: "recordDeployment(address,string,string,string,string)" },
    { sig: "totalDeployments()" },
    { sig: "getDeployments(address)" },
  ],
  templateRegistry: [
    { sig: "listSummaries(uint256,uint256)", when: (c) => c.templateRegistry.deployed },
    { sig: "getTemplate(uint256)", when: (c) => c.templateRegistry.deployed },
    { sig: "getTemplatesByCreator(address)", when: (c) => c.templateRegistry.deployed },
    {
      sig: "publish(string,string,string,string,uint96)",
      when: (c) => c.templateRegistry.deployed,
    },
    { sig: "deployWithTemplate(uint256)", when: (c) => c.templateRegistry.deployed },
    { sig: "withdraw()", when: (c) => c.templateRegistry.deployed },
    { sig: "pending(address)", when: (c) => c.templateRegistry.deployed },
    { sig: "protocolTreasury()", when: (c) => c.templateRegistry.deployed },
  ],
};

/** Whether the app may call `sig` on `contract` on this chain. */
export function appMayCall(contract: DeployedContract, chainId: number, sig: string): boolean {
  const entry = APP_CALLS[contract].find((c) => c.sig === sig);
  if (!entry) return false;
  return entry.when ? entry.when(chainCapabilities(chainId)) : true;
}
