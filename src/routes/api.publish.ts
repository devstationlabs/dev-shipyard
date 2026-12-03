import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { refundQuota, takeQuota } from "@/lib/records/usage.server";
import { recordPublished, recordUnpublished } from "@/lib/records/apps.server";
import { grantOwner } from "@/lib/agent-access/claims.server";
import {
  publishSite,
  readSite,
  sitesFor,
  siteStore,
  slugStatus,
  unpublishSite,
} from "@/lib/publish/sites.server";
import {
  addAppHost,
  addressCheck,
  capacityFor,
  claimAppHost,
  maxAppAliases,
  registersHosts,
  releaseAppHost,
  removeAppHost,
} from "@/lib/publish/app-host.server";
import { normaliseSlug } from "@/lib/publish/sites";
import { APPS_DOMAIN } from "@/lib/site-hosts";
import { agentSiteOwner } from "@/lib/hosting/sites.server";

// Publishes a built app to <name>.devstation.online.
//
// The files go into the console's own store (lib/publish/sites.server.ts) and
// are served by host from this same deployment (lib/publish/serve.server.ts);
// on Netlify each app's hostname is also added to the site's domain aliases
// (lib/publish/app-host.server.ts), which is what makes the address open. A
// published app is arbitrary user content on a DevStation hostname, so the
// wallet that first claims a name is the only one that can overwrite it.
//
// An app is recorded for the leaderboard and the showcase only once its
// address is live: a publish whose address could not be registered is saved,
// answered with live: false and the reason, and is not counted.

const PER_IP_LIMIT = 20;
/** Availability checks are typed one keystroke at a time, so this is far
 *  higher than the publish limits: it costs one store read. */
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
async function grantedOwner(request: Request): Promise<string | null> {
  return grantOwner(request.headers.get("cookie"));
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
          const status = await slugStatus(store, slug, (await grantedOwner(request)) ?? "");
          return Response.json({ ok: true, ...status });
        }

        const owner = url.searchParams.get("owner");
        if (!owner) {
          return Response.json({
            configured: !!(await siteStore()),
            addresses: await addressCheck(fetch, process.env),
          });
        }
        if (!ADDRESS.test(owner)) return fail("bad_owner", "Unknown wallet.", 400);
        // Listing is for your own sites only, the same rule as POST/DELETE.
        // The query used to be trusted as-is, so ?owner=<any wallet> listed
        // that wallet's sites, including unlisted ones it never linked
        // anywhere. The wallet listed is the one that signed the grant; the
        // query value only has to agree with it.
        const granted = await grantedOwner(request);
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
        const granted = await grantedOwner(request);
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

        const store = await siteStore();
        if (!store) return fail("unavailable", "Publishing is unavailable.", 503);

        // Netlify caps the addresses one site can have. A new app past the
        // cap is refused here, before today's quota is spent on it.
        const hosting = registersHosts();
        const limit = maxAppAliases();
        if (hosting) {
          const room = await capacityFor(store, parsed.data.slug, limit).catch(() => null);
          if (room && !room.ok) return fail("full", room.message, 503);
        }

        // A name the Coding Agent published (lib/hosting) is held there too.
        const agentHolder = await agentSiteOwner(normaliseSlug(parsed.data.slug) ?? "");
        if (agentHolder && agentHolder.toLowerCase() !== owner.toLowerCase()) {
          return fail("taken", "That name is taken by another account.", 409);
        }

        const who = { wallet: owner, ip };
        const quota = await takeQuota("publish", who);
        if (!quota.ok) return fail("rate_limited", quota.message, 429);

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
        if (!result.ok || !result.slug || !result.url) {
          await refundQuota("publish", who);
          return Response.json(result, { status: 400 });
        }
        const slug = result.slug;

        let address: { live: boolean; note?: string } = { live: true };
        if (hosting) {
          // Netlify routes a hostname only once the site lists it.
          const host = await addAppHost(store, slug, APPS_DOMAIN).catch(
            (err): { ok: false; message: string; full?: boolean } => {
              console.error("publish: address step failed:", err);
              return { ok: false, message: "The address could not be registered." };
            },
          );
          if (!host.ok && host.full) {
            // The last place went to another app between the check above and
            // now. A new app never had an address: take it down again (never
            // an app that was already there, which a republish replaced).
            const site = await readSite(store, slug).catch(() => null);
            if (site && site.createdAt === site.updatedAt)
              await unpublishSite(store, slug, owner).catch(() => undefined);
            await refundQuota("publish", who);
            return fail("full", host.message, 503);
          }
          if (!host.ok) {
            console.error("publish: address not registered:", host.message);
            address = { live: false, note: host.message };
          }
        } else {
          // No Netlify here (local, tests): still keep the list of apps that
          // should have an address, so a Netlify deployment starts from it.
          await claimAppHost(store, slug, Number.POSITIVE_INFINITY).catch(() => undefined);
        }

        if (address.live) {
          // DevStation's own record of it: the leaderboard and the showcase.
          // Only for an app people can actually open.
          await recordPublished({
            siteId: `site-${slug}`,
            url: result.url,
            name: slug,
            owner,
            hosted: "devstation",
          });
        } else {
          // Nothing went live, so this does not count against today's
          // allowance: publishing again retries the address.
          await refundQuota("publish", who);
        }
        return Response.json({ ...result, live: address.live, note: address.note });
      },

      DELETE: async ({ request }) => {
        // Taking a site down is the owner's decision: the wallet that signed
        // the grant must be the one in the site's manifest (unpublishSite).
        const granted = await grantedOwner(request);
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
        if (gone && slug) {
          await recordUnpublished(`site-${slug}`, owner);
          // Its address goes too, which frees a place for another app.
          if (registersHosts()) {
            const host = await removeAppHost(store, slug, APPS_DOMAIN).catch(() => null);
            if (!host?.ok) console.error("unpublish: address not removed:", host?.message);
          } else {
            await releaseAppHost(store, slug).catch(() => undefined);
          }
        }
        return Response.json({ ok: gone }, { status: gone ? 200 : 404 });
      },
    },
  },
});
