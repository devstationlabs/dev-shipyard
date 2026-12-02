import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { listingId } from "@/lib/marketplace/listing";

// Per-listing activity for the marketplace: tips from the chain, and clones and
// downloads counted by DevStation in the console's own records
// (lib/records/activity.server.ts). Sales and deploys already come with the
// listings themselves.
//
// Server-only modules are imported inside the handlers, so nothing of them
// reaches the browser bundle that imports these functions.

export interface ListingStats {
  tips: number;
  clones: number;
  downloads: number;
}

export const getMarketplaceStats = createServerFn({ method: "GET" })
  .inputValidator(z.object({ chainId: z.number().int().positive() }))
  .handler(async ({ data }) => {
    const [{ readListingActivity }, { marketplaceEvents }] = await Promise.all([
      import("@/lib/api/marketplace-activity.server"),
      import("@/lib/api/marketplace-logs.server"),
    ]);
    const [activity, tipped] = await Promise.all([
      readListingActivity(),
      marketplaceEvents(data.chainId, "Tipped"),
    ]);

    const listings: Record<string, ListingStats> = {};
    const row = (id: string) => (listings[id] ??= { tips: 0, clones: 0, downloads: 0 });
    for (const [id, counts] of Object.entries(activity ?? {})) {
      row(id).clones = counts.clone;
      row(id).downloads = counts.download;
    }
    // A creator tipping their own listing is not a tip. Keyed by the catalog
    // id, which names the network: listing numbers repeat across networks.
    for (const tip of tipped ?? []) {
      if (tip.actor !== tip.creator) row(listingId("market", tip.id, data.chainId)).tips += 1;
    }

    return {
      /** False when the records could not be read: clones and downloads are unknown, not zero. */
      activityAvailable: activity !== null,
      /** False when there is no marketplace on this chain or the explorer did not answer. */
      tipsAvailable: tipped !== null,
      listings,
    };
  });

// m-<n> is a Mainnet listing, m-<chain>-<n> one on another network.
const LISTING_ID = /^(?:b-[a-z0-9-]{1,80}|m-(?:\d{1,9}-)?\d{1,9}|t-\d{1,9})$/;
const HOUR_MS = 60 * 60 * 1000;

/** Counts one clone or download, once a day per person (the records do that):
 *  the signed-in wallet when there is one, otherwise the client address. */
export const recordMarketplaceActivity = createServerFn({ method: "POST" })
  .inputValidator(
    z.object({
      listing: z.string().regex(LISTING_ID),
      action: z.enum(["clone", "download"]),
    }),
  )
  .handler(async ({ data }) => {
    const [server, limits, claims, { recordListingActivity }] = await Promise.all([
      import("@tanstack/react-start/server"),
      import("@/lib/rateLimit.server"),
      import("@/lib/agent-access/claims.server"),
      import("@/lib/api/marketplace-activity.server"),
    ]);
    const caller = limits.clientKeyFromRequest(server.getRequest());
    if (!limits.checkRateLimit(`marketplace-activity:${caller}`, 120, HOUR_MS)) {
      return { counted: false };
    }
    const wallet = claims.ownerOf(
      claims.openClaims(claims.readCookie(server.getRequestHeader("cookie"), claims.CLAIM_COOKIE)),
    );
    const result = await recordListingActivity({
      listing: data.listing,
      action: data.action,
      caller,
      wallet,
    });
    return { counted: result.counted };
  });

/** Testnet listings that copy a template sold on QIE Mainnet (the same files
 *  as an active, paid Mainnet listing). The marketplace marks them "Mainnet
 *  only"; the file server does not hand their files out for test QIE. See
 *  lib/marketplace/mainnet-only.ts. Catalog id (m-<chain>-<n>) -> the
 *  Mainnet listing's catalog id (m-<n>). */
export const getMainnetOnlyListings = createServerFn({ method: "GET" })
  .inputValidator(z.object({ chainId: z.union([z.literal(1990), z.literal(1983)]) }))
  .handler(async ({ data }): Promise<{ copies: Record<string, string>; available: boolean }> => {
    const { mainnetOnlyListings } = await import("@/lib/marketplace/listing-files");
    try {
      const copies: Record<string, string> = {};
      for (const c of await mainnetOnlyListings(data.chainId)) {
        copies[listingId("market", c.id, data.chainId)] = listingId("market", c.mainnetId, 1990);
      }
      return { copies, available: true };
    } catch {
      return { copies: {}, available: false };
    }
  });
