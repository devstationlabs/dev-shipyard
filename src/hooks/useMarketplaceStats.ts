import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getMainnetOnlyListings,
  getMarketplaceStats,
  recordMarketplaceActivity,
} from "@/lib/api/marketplace-stats.functions";
import { useNetworkPref } from "@/lib/active-chain";
import { qieTestnet } from "@/lib/chains";

// What every marketplace item shows besides its price: tips from the chain,
// and clones and downloads counted by DevStation. Sales and deploys come with
// the listings themselves (useMarketplace, useTemplateDeploys).

/** Stats for one network's listings: the selected network unless one is named.
 *  Tips are read per network (each answer keys them by that network's listing
 *  ids, m-<n> or m-<chain>-<n>); clones and downloads are the same in every
 *  answer, keyed by listing id. */
export function useMarketplaceStats(chainOverride?: number) {
  const preferredChainId = useNetworkPref((s) => s.preferredChainId);
  const chainId = chainOverride ?? preferredChainId;
  return useQuery({
    queryKey: ["marketplace", "stats", chainId],
    staleTime: 60_000,
    queryFn: () => getMarketplaceStats({ data: { chainId } }),
  });
}

/** Testnet listings that copy a template sold on QIE Mainnet: catalog id ->
 *  the Mainnet listing's catalog id. The marketplace marks them "Mainnet
 *  only" and does not sell them. */
export function useMainnetOnlyListings(): ReadonlyMap<string, string> {
  const { data } = useQuery({
    queryKey: ["marketplace", "mainnet-only", qieTestnet.id],
    staleTime: 5 * 60_000,
    queryFn: () => getMainnetOnlyListings({ data: { chainId: qieTestnet.id } }),
  });
  return useMemo(() => new Map(Object.entries(data?.copies ?? {})), [data]);
}

/** Records a clone or download of a listing (b-…, m-…, m-<chain>-…, t-…). Fire and forget:
 *  counting must never get in the way of the person getting what they asked for. */
export function useRecordActivity() {
  const queryClient = useQueryClient();
  return useCallback(
    (listing: string, action: "clone" | "download") => {
      void recordMarketplaceActivity({ data: { listing, action } })
        .then((result) => {
          if (result.counted) {
            void queryClient.invalidateQueries({ queryKey: ["marketplace", "stats"] });
          }
        })
        .catch(() => undefined);
    },
    [queryClient],
  );
}
