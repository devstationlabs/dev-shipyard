import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { CLAIM_COOKIE, openClaims, ownerOf, readCookie } from "@/lib/agent-access/claims.server";
import {
  listingChain,
  readListingFiles,
  storeListingFiles,
  type ListingResult,
} from "@/lib/marketplace/listing-files";
import { listingStore } from "@/lib/marketplace/listing-storage.server";

// Marketplace files: upload as a listing's creator, download as a buyer.
//
// The files are kept by the console itself (Netlify Blobs on Netlify, a folder
// on disk elsewhere; see lib/marketplace/listing-storage.server.ts), and
// DevStationMarketplace on chain decides who may have them
// (lib/marketplace/listing-files.ts). This route decides WHO is asking: the
// wallet is the one that signed at /api/access, never one named in the
// request, so nobody can download under a buyer's address or upload under a
// creator's.
//
// Free listings download without signing in: the contract grants every wallet
// access to them, so the zero address is sent and the chain says yes.

const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const ANONYMOUS = "0x0000000000000000000000000000000000000000";
const WINDOW_MS = 60 * 60 * 1000;
const DOWNLOADS_PER_IP = 240;
const UPLOADS_PER_IP = 30;
const UPLOADS_PER_WALLET = 20;

const ids = z.object({
  chainId: z.coerce
    .number()
    .int()
    .positive()
    .max(2 ** 32),
  id: z.coerce.number().int().min(0).max(999_999_999),
});

const uploadSchema = ids.extend({
  files: z.record(z.string(), z.string()),
});

function fail(reason: string, message: string, status: number) {
  return Response.json({ ok: false, reason, message }, { status });
}

function grantedWallet(request: Request): string | null {
  const owner = ownerOf(openClaims(readCookie(request.headers.get("cookie"), CLAIM_COOKIE)));
  return owner && ADDRESS.test(owner) ? owner : null;
}

function reply(result: ListingResult) {
  return Response.json(result.body, {
    status: result.status,
    headers: { "cache-control": "no-store" },
  });
}

const NO_STORAGE = () =>
  fail(
    "storage_unavailable",
    "Listing files are not available on this server right now: its file storage is not set up. Try again later.",
    503,
  );

export const Route = createFileRoute("/api/listings")({
  server: {
    handlers: {
      // Download a listing's files: ?chainId=1990&id=3
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const parsed = ids.safeParse({
          chainId: url.searchParams.get("chainId"),
          id: url.searchParams.get("id"),
        });
        if (!parsed.success) return fail("invalid", "Unknown listing.", 400);
        const ip = clientKeyFromRequest(request);
        if (!checkRateLimit(`listings:get:${ip}`, DOWNLOADS_PER_IP, WINDOW_MS)) {
          return fail("rate_limited", "Too many downloads. Try again later.", 429);
        }
        const granted = grantedWallet(request);
        const store = await listingStore();
        if (!store) return NO_STORAGE();
        const result = await readListingFiles({
          chain: listingChain(),
          store,
          chainId: parsed.data.chainId,
          id: parsed.data.id,
          wallet: granted ?? ANONYMOUS,
        });
        // A paid listing, asked for by a browser that has not signed: it may be
        // the buyer or the creator, so ask them to sign (the client does this
        // on "no_grant") rather than telling someone who paid to buy it.
        if (!granted && result.status === 403) {
          return fail("no_grant", "Sign once with your wallet to download. It costs no gas.", 401);
        }
        return reply(result);
      },

      // Upload a listing's files, as its creator, after publishing on-chain.
      PUT: async ({ request }) => {
        const wallet = grantedWallet(request);
        if (!wallet) {
          return fail(
            "no_grant",
            "Connect your wallet and sign once to upload. It costs no gas.",
            401,
          );
        }
        const raw = await request.json().catch(() => null);
        const parsed = uploadSchema.safeParse(raw);
        if (!parsed.success) return fail("invalid_body", "Malformed upload.", 400);

        const ip = clientKeyFromRequest(request);
        if (!checkRateLimit(`listings:put:ip:${ip}`, UPLOADS_PER_IP, WINDOW_MS)) {
          return fail("rate_limited", "Too many uploads. Try again later.", 429);
        }
        if (
          !checkRateLimit(
            `listings:put:wallet:${wallet.toLowerCase()}`,
            UPLOADS_PER_WALLET,
            WINDOW_MS,
          )
        ) {
          return fail("rate_limited", "Too many uploads from this wallet.", 429);
        }
        const store = await listingStore();
        if (!store) return NO_STORAGE();
        return reply(
          await storeListingFiles({
            chain: listingChain(),
            store,
            chainId: parsed.data.chainId,
            id: parsed.data.id,
            owner: wallet,
            files: parsed.data.files,
          }),
        );
      },
    },
  },
});
