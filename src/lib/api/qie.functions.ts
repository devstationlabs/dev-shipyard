import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

// .qie names for the browser: one request per batch of wallets on screen,
// answered from the server's cache (see lib/qie/names.server.ts).

const address = z.string().regex(/^0x[a-fA-F0-9]{40}$/);
const HOUR_MS = 60 * 60 * 1000;

/** Each uncached wallet can cost several explorer calls, so the allowance
 *  is counted in WALLETS, not requests: a visitor may look up `limit` wallets
 *  an hour. Past it, addresses show without names rather than failing. */
async function allowed(bucket: string, limit: number, wallets = 1): Promise<boolean> {
  const [server, limits] = await Promise.all([
    import("@tanstack/react-start/server"),
    import("@/lib/rateLimit.server"),
  ]);
  const key = `${bucket}:${limits.clientKeyFromRequest(server.getRequest())}`;
  for (let i = 0; i < wallets; i++) {
    if (!limits.checkRateLimit(key, limit, HOUR_MS)) return false;
  }
  return true;
}

/** The name to show for each wallet: { "0xabc…": { full, free } | null }. */
export const getQieNames = createServerFn({ method: "POST" })
  // The browser sends batches of 8; a little headroom, no more.
  .inputValidator(z.object({ addresses: z.array(address).min(1).max(16) }))
  .handler(async ({ data }) => {
    const wallets = new Set(data.addresses.map((a) => a.toLowerCase())).size;
    if (!(await allowed("qie-names", 3000, wallets))) return {} as Record<string, never>;
    const { primaryNames } = await import("@/lib/qie/names.server");
    const names = await primaryNames(data.addresses);
    // Only what a label needs: the full name and whether it was a free one.
    return Object.fromEntries(
      Object.entries(names).map(([a, n]) => [a, n ? { full: n.full, free: !!n.free } : null]),
    ) as Record<string, { full: string; free: boolean } | null>;
  });

/** A wallet's full QIE identity, for its dashboard. */
export const getQieIdentity = createServerFn({ method: "GET" })
  .inputValidator(z.object({ address }))
  .handler(async ({ data }) => {
    // An error, not null: null would read as "this wallet has no QIE ID",
    // and the owner would be told to register a name they already hold.
    if (!(await allowed("qie-identity", 240))) {
      throw new Error("Too many profile lookups. Try again in a few minutes.");
    }
    const { identity } = await import("@/lib/qie/names.server");
    return identity(data.address);
  });
