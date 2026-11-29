import { useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { getExplorerData } from "@/lib/api/explorer.functions";

import { useExplorerNetwork, chainIdForSlug } from "@/lib/explorer/network";

// Generic explorer fetch hook, scoped to the network in the URL
// (/explorer/testnet|mainnet). `path` is a Blockscout v2 path like
// "/transactions" or "/addresses/0x..../logs": the SAME path convention is
// Every supported chain is Blockscout-backed, so one fetcher serves them all.
export function useExplorer<T = unknown>(
  path: string | null,
  opts?: { refetchInterval?: number; enabled?: boolean },
) {
  const network = useExplorerNetwork();
  const chainId = chainIdForSlug(network);
  const query = useQuery({
    queryKey: ["explorer", chainId, path],
    queryFn: async () => {
      const res = (await getExplorerData({ data: { chainId, path: path as string } })) as
        | { ok: true; data: unknown }
        | { ok: false; error: string };
      if (!res.ok) throw new Error(res.error);
      return res.data as T;
    },
    enabled: (opts?.enabled ?? true) && !!path,
    refetchInterval: opts?.refetchInterval,
    placeholderData: keepPreviousData,
    staleTime: 5_000,
    retry: 1,
  });
  return query;
}

// Convenience: items + next_page_params from a Blockscout list response.
export interface PagedResponse<T> {
  items: T[];
  next_page_params: Record<string, unknown> | null;
}

// Build a path with Blockscout pagination params appended.
export function withPageParams(path: string, params: Record<string, unknown> | null): string {
  if (!params) return path;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v != null) qs.set(k, String(v));
  }
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}${qs.toString()}`;
}

// Cursor pagination over a Blockscout v2 list endpoint, the same Prev/Next
// stack the blocks/txns list pages keep inline, packaged for the address and
// token sub-tabs (which used to show only the first page with no way on).
// Blockscout pages by an opaque next_page_params object, not a page number,
// so going back means remembering every cursor we came through. `offset` is
// how many items precede the current page, for rank columns like "#".
// The stack is tied to `basePath`: switching to another address or token
// starts again at page one instead of replaying a cursor from the old one.
export function usePagedExplorer<T>(basePath: string | null) {
  type Step = { cursor: Record<string, unknown> | null; offset: number };
  const first: Step[] = [{ cursor: null, offset: 0 }];
  const [state, setState] = useState<{ base: string | null; stack: Step[] }>({
    base: basePath,
    stack: first,
  });
  const stack = state.base === basePath ? state.stack : first;
  const top = stack[stack.length - 1];
  const path = basePath ? withPageParams(basePath, top.cursor) : null;
  const { data, isFetching, isError, error, refetch } = useExplorer<PagedResponse<T>>(path);
  const next = data?.next_page_params ?? null;
  return {
    data,
    isFetching,
    isError,
    error,
    refetch,
    offset: top.offset,
    pager: {
      hasPrev: stack.length > 1,
      hasNext: !!next && !isFetching,
      onPrev: () =>
        setState({ base: basePath, stack: stack.length > 1 ? stack.slice(0, -1) : stack }),
      onNext: () => {
        if (!next) return;
        setState({
          base: basePath,
          stack: [...stack, { cursor: next, offset: top.offset + (data?.items.length ?? 0) }],
        });
      },
    },
  };
}
