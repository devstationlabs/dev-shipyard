import { chainConfig } from "@/lib/chains";
import { fetchExplorer } from "@/lib/api/explorer-fetch";

/**
 * Who actually created each contract, from the explorer.
 *
 * ProjectRegistry.recordDeployment accepts any address from anyone, so a
 * (submitter, address) pair in its history proves nothing: an attacker could
 * record somebody else's contract and then label it "AUTO". The creator is
 * ground truth from the chain, and an AUTO label is only kept when its
 * submitter is the wallet that deployed the contract. Returns null when the
 * lookup fails, so the caller fails closed.
 */
export async function contractCreators(
  chainId: number,
  addresses: string[],
): Promise<Map<string, string> | null> {
  const creators = new Map<string, string>();
  const unique = [...new Set(addresses.map((a) => a.toLowerCase()))];
  const api = chainConfig(chainId).explorerApiUrl;
  try {
    for (let i = 0; i < unique.length; i += 10) {
      const batch = unique.slice(i, i + 10);
      const url = `${api}?module=contract&action=getcontractcreation&contractaddresses=${batch.join(",")}`;
      const resp = await fetchExplorer(url);
      const json = (await resp.json()) as {
        result?: Array<{ contractAddress?: string; contractCreator?: string }> | null;
      };
      for (const row of json.result ?? []) {
        if (row.contractAddress && row.contractCreator) {
          creators.set(row.contractAddress.toLowerCase(), row.contractCreator.toLowerCase());
        }
      }
    }
    return creators;
  } catch {
    return null;
  }
}
