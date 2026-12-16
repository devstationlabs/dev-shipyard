import { timingSafeEqual } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { reconcileAppHosts, registersHosts } from "@/lib/publish/app-host.server";
import { siteStore } from "@/lib/publish/sites.server";
import { APPS_DOMAIN } from "@/lib/site-hosts";

// Makes the site's Netlify domain list right: every published app's host
// (and its old one, with LEGACY_APPS_DOMAIN), www., and the old domain's own
// hosts (lib/publish/app-host.server.ts). A publish or unpublish does the
// same; this does it without one. The Netlify scheduled function
// site-hosts-check (scripts/build-netlify-functions.ts) calls it every hour
// with Authorization: Bearer $CRON_SECRET, and it can be called by hand the
// same way after a deploy. Without CRON_SECRET set, it refuses.

function authorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET ?? "";
  if (secret.length < 16) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export const Route = createFileRoute("/api/cron/site-hosts")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!authorised(request)) return Response.json({ ok: false }, { status: 401 });
        if (!registersHosts())
          return Response.json({ ok: true, skipped: "NETLIFY_SITE_TOKEN is not set" });
        const store = await siteStore();
        if (!store) return Response.json({ ok: false, message: "no site store" }, { status: 503 });
        const r = await reconcileAppHosts(store, APPS_DOMAIN).catch((error) => {
          console.error("site hosts check failed", error);
          return { ok: false, message: "The check failed. See the function log." };
        });
        return Response.json(
          { ok: r.ok, message: r.message, aliases: "aliases" in r ? r.aliases?.length : undefined },
          { status: r.ok ? 200 : 502 },
        );
      },
    },
  },
});
