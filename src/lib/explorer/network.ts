import { useParams } from "@tanstack/react-router";
import { qieTestnet, qieMainnet, DEFAULT_CHAIN } from "@/lib/chains";
import { PUBLIC_SITE_URL } from "@/lib/site-hosts";

// The explorer puts the network in the URL (/explorer/testnet, /explorer/mainnet)
// so a link unambiguously refers to one QIE network. These helpers map between
// the URL slug and the chain id. Any other slug redirects to the default
// network (see explorer.$network.tsx), so old links do not dead-end.

export type NetworkSlug = "testnet" | "mainnet";

const SLUG_CHAIN_ID: Record<NetworkSlug, number> = {
  testnet: qieTestnet.id,
  mainnet: qieMainnet.id,
};

export function isNetworkSlug(v: string | undefined): v is NetworkSlug {
  return !!v && Object.prototype.hasOwnProperty.call(SLUG_CHAIN_ID, v);
}

export function chainIdForSlug(slug: NetworkSlug): number {
  return SLUG_CHAIN_ID[slug];
}

export function slugForChainId(chainId: number): NetworkSlug {
  return (
    (Object.keys(SLUG_CHAIN_ID) as NetworkSlug[]).find((s) => SLUG_CHAIN_ID[s] === chainId) ??
    "mainnet"
  );
}

export function networkLabel(slug: NetworkSlug): string {
  return slug.endsWith("mainnet") ? "Mainnet" : "Testnet";
}

// Groups the explorer's network slugs by chain family, for the family + network
// switcher in the explorer header. Each entry's `label` is the family's display
// name ("QIE").
export const EXPLORER_CHAIN_FAMILIES: Array<{
  label: string;
  testnetSlug: NetworkSlug;
  mainnetSlug?: NetworkSlug;
}> = [{ label: "QIE", testnetSlug: "testnet", mainnetSlug: "mainnet" }];

export function familyForSlug(slug: NetworkSlug) {
  return (
    EXPLORER_CHAIN_FAMILIES.find((f) => f.testnetSlug === slug || f.mainnetSlug === slug) ??
    EXPLORER_CHAIN_FAMILIES[0]
  );
}

// Flattened { slug, label } list for the explorer's single network dropdown,
// "QIE Testnet" or "QIE Mainnet".
export const EXPLORER_NETWORK_OPTIONS: Array<{ slug: NetworkSlug; label: string }> =
  EXPLORER_CHAIN_FAMILIES.flatMap((f) => [
    { slug: f.testnetSlug, label: `${f.label} ${networkLabel(f.testnetSlug)}` },
    ...(f.mainnetSlug
      ? [{ slug: f.mainnetSlug, label: `${f.label} ${networkLabel(f.mainnetSlug)}` }]
      : []),
  ]);

// Public, shareable base URL for DevStation's own explorer on a given network,
// e.g. https://devstation.online/explorer/mainnet. Used in generated artifacts
// (.env, hackathon submission) so every explorer reference is DevStation's own.
export const DEVSTATION_SITE = PUBLIC_SITE_URL;
export function devstationExplorerBase(slug: NetworkSlug): string {
  return `${DEVSTATION_SITE}/explorer/${slug}`;
}

// The app's default network, expressed as an explorer slug: QIE mainnet
// (see chains.ts's DEFAULT_CHAIN).
export const DEFAULT_NETWORK_SLUG: NetworkSlug = slugForChainId(DEFAULT_CHAIN.id);

// Reads the active explorer network from the route's $network param. Defaults
// to the app's default network when not inside a network-scoped explorer route.
export function useExplorerNetwork(): NetworkSlug {
  const params = useParams({ strict: false }) as { network?: string };
  return isNetworkSlug(params.network) ? params.network : DEFAULT_NETWORK_SLUG;
}
