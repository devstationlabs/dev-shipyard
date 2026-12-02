import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { refundQuota, takeQuota } from "@/lib/records/usage.server";
import { recordPublished, recordUnpublished } from "@/lib/records/apps.server";
import { CLAIM_COOKIE, openClaims, ownerOf, readCookie } from "@/lib/agent-access/claims.server";
import {
  publishSite,
  sitesFor,
  siteStore,
  slugStatus,
  unpublishSite,
} from "@/lib/publish/sites.server";
import {
  addAppHost,
  addressCheck,
  registersHosts,
  removeAppHost,
} from "@/lib/publish/app-host.server";
import { normaliseSlug } from "@/lib/publish/sites";
import { APPS_DOMAIN } from "@/lib/site-hosts";

// Publishes a built app to <name>.devstation.online.
//
// A thin proxy in front of the runner's /publish, for the same reason the other
// runner-backed routes here are proxies: the runner's token must never reach a
// browser.
//
// Apps are hosted on the runner host rather than on Netlify because a subdomain
// there costs a site from a limited plan, while here it is a directory. See
// services/runner/src/publish.ts for the ownership and path-safety rules: a
// published app is arbitrary user content on a DevStation hostname, so the
// wallet that first claims a name is the only one that can overwrite it.

const PER_IP_LIMIT = 20;
/** Availability checks are typed one keystroke at a time, so this is far
 *  higher than the publish limits: it costs a file-system stat. */
const CHECK_LIMIT = 300;
const PER_WALLET_LIMIT = 10;
const WINDOW_MS = 60 * 60 * 1000;

const ADDRESS = /^0x[a-fA-F0-9]{40}$/;

const publishSchema = z.object({
  slug: z.string().min(1).max(60),
  files: z.record(z.string(), z.string()),
  owner: z.string().regex(ADDRESS),
  /** Publish at a free address instead of failing when the wanted one was
   *  claimed between the check and this call. */
  fallback: z.boolean().optional(),
});

const removeSchema = z.object({
  slug: z.string().min(1).max(60),
  owner: z.string().regex(ADDRESS),
});

function fail(reason: string, message: string, status: number) {
  return Response.json({ ok: false, reason, message }, { status });
}

/** The verified wallet behind this request, or null. One signature at
 *  /api/access issues the cookie; see api.access.ts for why it is a grant
 *  rather than a signature per call. */
function grantedOwner(request: Request): string | null {
  return ownerOf(openClaims(readCookie(request.headers.get("cookie"), CLAIM_COOKIE)));
}

const NO_GRANT = [
  "no_grant",
  "Connect a wallet and sign once to use this. It costs no gas.",
  401,
] as const;

export const Route = createFileRoute("/api/publish")({
  server: {
    handlers: {
      // Reports availability, or lists the caller's own sites.
      GET: async ({ request }) => {
        const url = new URL(request.url);

        // Is this address free? The wallet comes from the signed grant, never
        // from the query: whether an address is YOURS is nobody else's to ask.
        const slug = url.searchParams.get("slug");
        if (slug !== null) {
          const caller = clientKeyFromRequest(request);
          if (!checkRateLimit(`publish:check:${caller}`, CHECK_LIMIT, WINDOW_MS)) {
            return fail("rate_limited", "Too many checks. Wait a moment.", 429);
          }
          const store = await siteStore();
          if (!store) return fail("unavailable", "Publishing is unavailable.", 503);
          const status = await slugStatus(store, slug, grantedOwner(request) ?? "");
          return Response.json({ ok: true, ...status });
        }

        const owner = url.searchParams.get("owner");
        if (!owner) {
          return Response.json({
            configured: !!(await siteStore()),
            addresses: await addressCheck(fetch, process.env, APPS_DOMAIN),
          });
        }
        if (!ADDRESS.test(owner)) return fail("bad_owner", "Unknown wallet.", 400);
        // Listing is for your own sites only, the same rule as POST/DELETE.
        // The query used to be trusted as-is, so ?owner=<any wallet> listed
        // that wallet's sites, including unlisted ones it never linked
        // anywhere. The wallet listed is the one that signed the grant; the
        // query value only has to agree with it.
        const granted = grantedOwner(request);
        if (!granted) return fail(...NO_GRANT);
        if (owner.toLowerCase() !== granted.toLowerCase()) {
          return fail("owner_mismatch", "You can only list your own sites.", 403);
        }
        const store = await siteStore();
        if (!store) return fail("unavailable", "Publishing is unavailable.", 503);
        return Response.json({ ok: true, sites: await sitesFor(store, granted) });
      },

      POST: async ({ request }) => {
        // This spends the operator's build and hosting resources, so it is not
        // something an anonymous caller gets to do. Before this the only
        // control was an in-memory IP limit, which rateLimit.server.ts says in
        // its own header is friction rather than a boundary.
        const granted = grantedOwner(request);
        if (!granted) return fail(...NO_GRANT);

        const raw = await request.json().catch(() => null);
        const parsed = publishSchema.safeParse(raw);
        if (!parsed.success) return fail("invalid_body", "Malformed publish request.", 400);
        // The owner is the wallet that signed, not the one in the body. A site
        // is owned by whoever published it, and before the grant existed a
        // caller could name any wallet and publish under it.
        const { owner: claimedOwner } = parsed.data;
        if (claimedOwner.toLowerCase() !== granted.toLowerCase()) {
          return fail("owner_mismatch", "You can only publish under your own wallet.", 403);
        }
        const owner = granted;

        const ip = clientKeyFromRequest(request);
        if (!checkRateLimit(`publish:ip:${ip}`, PER_IP_LIMIT, WINDOW_MS)) {
          return fail("rate_limited", "Too many publishes. Try again later.", 429);
        }
        if (!checkRateLimit(`publish:wallet:${owner.toLowerCase()}`, PER_WALLET_LIMIT, WINDOW_MS)) {
          return fail("rate_limited", "Too many publishes from this wallet.", 429);
        }

        const who = { wallet: owner, ip };
        const quota = await takeQuota("publish", who);
        if (!quota.ok) return fail("rate_limited", quota.message, 429);

        const store = await siteStore();
        if (!store) {
          await refundQuota("publish", who);
          return fail("unavailable", "Publishing is unavailable.", 503);
        }
        const result = await publishSite(
          store,
          {
            slug: parsed.data.slug,
            files: parsed.data.files,
            owner,
            fallback: parsed.data.fallback === true,
          },
          APPS_DOMAIN,
        ).catch((err) => {
          console.error("publish:", err);
          return { ok: false, message: "The publish failed. Try again." } as const;
        });
        let address: { live: boolean; note?: string } = { live: true };
        if (result.ok && result.slug && registersHosts()) {
          // Netlify routes a hostname only once the site lists it.
          const host = await addAppHost(`${result.slug}.${APPS_DOMAIN}`);
          if (!host.ok) {
            console.error("publish: address not registered:", host.message);
            address = { live: false, note: host.message };
          }
        }
        if (result.ok && result.url) {
          // DevStation's own record of it: the leaderboard and the showcase.
          await recordPublished({
            siteId: `site-${result.slug}`,
            url: result.url,
            name: result.slug ?? parsed.data.slug,
            owner,
            hosted: "devstation",
          });
        } else {
          await refundQuota("publish", who);
        }
        return Response.json(
          result.ok ? { ...result, live: address.live, note: address.note } : result,
          { status: result.ok ? 200 : 400 },
        );
      },

      DELETE: async ({ request }) => {
        // Taking a site down is the owner's decision. The runner enforces the
        // same rule from the header this sends; both check, because either one
        // alone is a single point of failure for somebody else's site.
        const granted = grantedOwner(request);
        if (!granted) return fail(...NO_GRANT);

        const raw = await request.json().catch(() => null);
        const parsed = removeSchema.safeParse(raw);
        if (!parsed.success) return fail("invalid_body", "Malformed request.", 400);
        if (parsed.data.owner.toLowerCase() !== granted.toLowerCase()) {
          return fail("owner_mismatch", "You can only remove your own sites.", 403);
        }
        const owner = granted;
        const store = await siteStore();
        if (!store) return fail("unavailable", "Publishing is unavailable.", 503);
        const gone = await unpublishSite(store, parsed.data.slug, owner);
        const slug = normaliseSlug(parsed.data.slug);
        if (gone && slug) await recordUnpublished(`site-${slug}`, owner);
        if (gone && slug && registersHosts())
          await removeAppHost(`${slug}.${APPS_DOMAIN}`).catch(() => undefined);
        return Response.json({ ok: gone }, { status: gone ? 200 : 404 });
      },
    },
  },
});
