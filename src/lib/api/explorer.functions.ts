import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { qieChainId } from "@/lib/api/chain-id";
import { chainConfig } from "@/lib/chains";
import { fetchExplorer, explorerApiUrl } from "@/lib/api/explorer-fetch";

// Server-side proxy to the QIE explorer's Blockscout v2 API. Fetching from the
// server avoids browser CORS limits and keeps the explorer working in SSR. The
// host is fixed by chainId (testnet vs mainnet); only the path within /api/v2
// varies, and it is validated against the known resource namespace so this
// cannot be used to fetch arbitrary URLs.

// JSON-serializable value type (TanStack Start validates server-fn returns are
// serializable, so the proxied Blockscout payload can't be typed as `unknown`).
type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue };

const input = z.object({
  chainId: qieChainId,
  path: z.string().min(1).max(512),
});

export const getExplorerData = createServerFn({ method: "GET" })
  .inputValidator(input)
  .handler(async ({ data }) => {
    const { chainId, path } = data;
    // explorerApiUrl is the boundary: it decodes the path to a fixed point,
    // refuses dot segments and encoded separators however they are spelled
    // (a bare includes("..") check missed "%2e%2e", which the URL parser still
    // resolves as ".."), and re-checks the normalised URL is inside /api/v2 on
    // the fixed, chainId-derived explorer host. See explorer-fetch.ts.
    const url = explorerApiUrl(chainConfig(chainId).explorerUrl, path);
    if (!url) {
      return { ok: false as const, status: 400, error: "Unsupported explorer path" };
    }
    try {
      // redirect: "manual" so an upstream 3xx cannot walk the request out of
      // the validated namespace (or off the host): it surfaces as a non-ok
      // status below instead of being followed.
      const resp = await fetchExplorer(url, {
        headers: { accept: "application/json" },
        redirect: "manual",
      });
      if (!resp.ok) {
        return {
          ok: false as const,
          status: resp.status,
          error: `Explorer returned ${resp.status}`,
        };
      }
      const json = (await resp.json()) as JsonValue;
      return { ok: true as const, status: 200, data: json };
    } catch (e) {
      return {
        ok: false as const,
        status: 502,
        error: e instanceof Error ? e.message : "Explorer unreachable",
      };
    }
  });
