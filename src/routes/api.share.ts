import { createFileRoute } from "@tanstack/react-router";
import { namedStore } from "@/lib/marketplace/listing-storage.server";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { takeQuota } from "@/lib/records/usage.server";
import { grantedOwner } from "@/lib/accounts.server";
import { checkSnapshot, SHARE_ID, SHARE_MAX_BYTES, shareId } from "@/lib/share/snapshot";

// Shared editor projects: "Share" in the editor stores a snapshot of the files
// and returns a link that opens them as a copy, ready to compile and deploy.
//
// POST /api/share  { name?, main?, files: { path: content } }  -> { id }
// GET  /api/share?id=<id>                                       -> { name, main, files }
//
// Snapshots are keyed by their own content hash (lib/share/snapshot.ts), so
// sharing the same project twice stores it once and links cannot be guessed.
// Cross-site POSTs are refused for every route in src/server.ts.

const PER_IP_PER_HOUR = 30;
const HOUR = 60 * 60 * 1000;
/** JSON overhead on top of the file bytes the snapshot itself allows. */
const MAX_BODY = SHARE_MAX_BYTES * 2;

function fail(status: number, message: string) {
  return Response.json({ ok: false, message }, { status });
}

const store = () => namedStore("shared-projects", "SHARES_DIR", "shares");

export const Route = createFileRoute("/api/share")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const id = new URL(request.url).searchParams.get("id") ?? "";
        if (!SHARE_ID.test(id)) return fail(400, "That share link is not valid.");
        const s = await store();
        if (!s) return fail(503, "Sharing is not set up on this deployment.");
        const raw = await s.read(`${id}.json`).catch(() => null);
        if (!raw) return fail(404, "This shared project was not found.");
        return new Response(raw, {
          headers: {
            "content-type": "application/json",
            // Content-addressed: the same id is always the same files.
            "cache-control": "public, max-age=31536000, immutable",
          },
        });
      },

      POST: async ({ request }) => {
        const text = await request.text().catch(() => "");
        if (text.length > MAX_BODY) return fail(413, "This project is too large to share.");
        let body: unknown;
        try {
          body = JSON.parse(text);
        } catch {
          return fail(400, "Malformed request.");
        }
        const checked = checkSnapshot(body);
        if (!checked.ok) return fail(400, checked.reason);

        const ip = clientKeyFromRequest(request);
        if (!checkRateLimit(`share:${ip}`, PER_IP_PER_HOUR, HOUR)) {
          return fail(429, "Too many shares from here in the last hour. Try again later.");
        }
        // Today's count, shared by every instance.
        const quota = await takeQuota("share", { wallet: await grantedOwner(request), ip });
        if (!quota.ok) return fail(429, quota.message);
        const s = await store();
        if (!s) return fail(503, "Sharing is not set up on this deployment.");
        const id = await shareId(checked.snapshot);
        try {
          // Same id, same content: writing again is harmless, so no lookup.
          await s.write(`${id}.json`, JSON.stringify(checked.snapshot));
        } catch {
          return fail(502, "The project could not be saved. Try again shortly.");
        }
        return Response.json({ ok: true, id });
      },
    },
  },
});
