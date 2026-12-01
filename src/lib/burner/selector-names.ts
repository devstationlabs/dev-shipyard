// A name for a function call DevStation cannot decode, for the approval
// screen: contracts compiled outside DevStation (in Remix, say) come with no
// ABI here, so a call shows only as its 4-byte selector.
//
// The name comes from a public signature list (openchain.xyz) and is checked
// here: a signature is shown only if its keccak hash IS the selector, so the
// list cannot put a different function's name on the screen. Two functions
// can share a selector, so it is offered as "probably", never as fact, and
// only the selector (already public in the transaction) is sent.

import { toFunctionSelector, type Hex } from "viem";

const LOOKUP = "https://api.openchain.xyz/signature-database/v1/lookup";
const cache = new Map<string, Promise<string[]>>();

/** Signatures whose selector matches, best first; [] when none or offline. */
export function selectorNames(selector: string, fetcher: typeof fetch = fetch): Promise<string[]> {
  const sel = selector.toLowerCase();
  if (!/^0x[0-9a-f]{8}$/.test(sel)) return Promise.resolve([]);
  const hit = cache.get(sel);
  if (hit) return hit;
  const job = (async () => {
    try {
      const res = await fetcher(`${LOOKUP}?function=${sel}&filter=true`, {
        signal: AbortSignal.timeout(3_000),
      });
      const body = (await res.json()) as {
        result?: { function?: Record<string, Array<{ name?: unknown }> | null> };
      };
      const names = (body.result?.function?.[sel] ?? [])
        .map((e) => (typeof e?.name === "string" ? e.name : ""))
        .filter((name) => {
          try {
            return name.length < 200 && toFunctionSelector(name).toLowerCase() === sel;
          } catch {
            return false;
          }
        });
      return [...new Set(names)].slice(0, 3);
    } catch {
      cache.delete(sel); // offline: ask again next time
      return [];
    }
  })();
  cache.set(sel, job);
  return job;
}

export type { Hex };
