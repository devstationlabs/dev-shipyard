// DevStation's own contracts, by name, and what their calls do in plain words.
//
// After a deploy the console asks for one or two more approvals: saving the
// deployment to the person's projects and naming the contract in the label
// registry. On the approval screen those used to read as "Unknown contract
// 0x75d7…a27b, source not verified", which is exactly what a phishing prompt
// looks like. Naming the contract and saying what the call is for, and that
// it is optional, lets someone approve (or skip) it knowingly.

import { appMayCall, type DeployedContract } from "@/lib/onchain/capabilities";
import {
  isContractConfigured,
  labelRegistryAddress,
  marketplaceAddress,
  projectRegistryAddress,
  templateRegistryAddress,
} from "@/lib/contracts";

export interface DevStationContract {
  name: string;
  /** One sentence: what the contract is for. */
  about: string;
}

const CONTRACTS: Array<
  { address: (chainId: number) => string; kind: DeployedContract } & DevStationContract
> = [
  {
    kind: "projectRegistry",
    address: projectRegistryAddress,
    name: "DevStation Project Registry",
    about: "Keeps the list of contracts you deployed with DevStation.",
  },
  {
    kind: "labelRegistry",
    address: labelRegistryAddress,
    name: "DevStation Label Registry",
    about: "Gives contracts readable names in the explorer and Routebook.",
  },
  {
    kind: "templateRegistry",
    address: templateRegistryAddress,
    name: "DevStation Template Registry",
    about: "Lists community templates and records their deploys.",
  },
  {
    kind: "marketplace",
    address: marketplaceAddress,
    name: "DevStation Marketplace",
    about: "Sells and records marketplace listings.",
  },
];

function find(address: string, chainId: number) {
  const a = address.toLowerCase();
  for (const c of CONTRACTS) {
    const at = c.address(chainId);
    if (isContractConfigured(at as `0x${string}`) && at.toLowerCase() === a) return c;
  }
  return null;
}

/** The DevStation contract at this address on this chain, if it is one. */
export function devStationContract(address: string, chainId: number): DevStationContract | null {
  const c = find(address, chainId);
  return c ? { name: c.name, about: c.about } : null;
}

/** What a call to one of DevStation's contracts does, for the approval screen. */
const EXPLAINED: Record<string, string> = {
  recordDeployment:
    "Saves this deployment to your DevStation projects, so it shows on your dashboard and counts on the leaderboard. Optional: the contract is already deployed, and you can save it later from Projects.",
  submitLabel:
    "Gives the contract a readable name in the explorer and Routebook. Optional: the contract works the same without it.",
  recordDeploy: "Records that you deployed this marketplace item, so it counts for its creator.",
  recordDeployWithMaxPrice:
    "Records that you deployed this marketplace item, so it counts for its creator.",
  deployWithTemplate:
    "Pays for a community template and records the deploy for its author. It does not deploy anything: the contract is deployed in a separate transaction.",
  buy: "Buys this marketplace listing. The price goes to its creator, minus DevStation's fee.",
  buyWithMaxPrice:
    "Buys this marketplace listing. The price goes to its creator, minus DevStation's fee.",
  tip: "Sends a tip to the listing's creator.",
  feature: "Pays to feature your listing in the marketplace for the days you chose.",
  featureWithMaxPrice: "Pays to feature your listing in the marketplace for the days you chose.",
  publish: "Publishes your listing so others can find it.",
  update: "Updates your listing.",
  updateContent: "Updates your listing's files.",
  withdraw: "Moves your earnings from the contract to your wallet.",
  withdrawTo: "Moves your earnings from the contract to the address you chose.",
};

/** Functions only some deployed versions have (see lib/onchain/capabilities):
 *  explained only where the contract on this chain answers them. */
const GATED: Record<string, string> = {
  recordDeployWithMaxPrice: "recordDeployWithMaxPrice(uint256,uint256)",
  buyWithMaxPrice: "buyWithMaxPrice(uint256,uint256)",
  featureWithMaxPrice: "featureWithMaxPrice(uint256,uint256,uint256)",
  withdrawTo: "withdrawTo(address,address)",
};

export function explainDevStationCall(
  address: string,
  chainId: number,
  functionName: string,
): string | null {
  const c = find(address, chainId);
  if (!c) return null;
  const gated = GATED[functionName];
  if (gated && !appMayCall(c.kind, chainId, gated)) return null;
  return EXPLAINED[functionName] ?? null;
}
