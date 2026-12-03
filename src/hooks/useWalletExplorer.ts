import { useQuery } from "@tanstack/react-query";
import { getExplorerData } from "@/lib/api/explorer.functions";

/** A Blockscout v2 read for the Wallet page, on the network the app has
 *  selected (the explorer's own hook takes the network from its URL). */
export function useWalletExplorer<T>(
  chainId: number,
  path: string | null,
  opts: { refetchInterval?: number } = {},
) {
  return useQuery({
    queryKey: ["wallet-explorer", chainId, path],
    enabled: !!path,
    staleTime: 10_000,
    retry: 1,
    refetchInterval: opts.refetchInterval,
    queryFn: async () => {
      const res = (await getExplorerData({
        data: { chainId: chainId as 1983 | 1990, path: path! },
      })) as { ok: true; data: unknown } | { ok: false; error: string };
      if (!res.ok) throw new Error(res.error);
      return res.data as T;
    },
  });
}
