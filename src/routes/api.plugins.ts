import { createFileRoute } from "@tanstack/react-router";
import { namedStore } from "@/lib/marketplace/listing-storage.server";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { takeQuota } from "@/lib/records/usage.server";
import { grantedOwner } from "@/lib/accounts.server";

// Partners submit a plugin for DevStation to review and list.
//
// POST /api/plugins  { manifestUrl, contact?, note? }  -> { ok, id }
//
// Only the URL and how to reach the partner are stored. The server does not
// fetch the manifest (that would let anyone make it request any URL); the
// reviewer opens it. Cross-site POSTs are refused for every route in
// src/server.ts.

const PER_IP_PER_HOUR = 10;
const HOUR = 60 * 60 * 1000;

function fail(status: number, message: string) {
  return Response.json({ ok: false, message }, { status });
}

const store = () =>
  namedStore("plugin-submissions", "PLUGIN_SUBMISSIONS_DIR", "plugin-submissions");

export const Route = createFileRoute("/api/plugins")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const text = await request.text().catch(() => "");
        if (text.length > 4000) return fail(413, "That is too long.");
        let body: { manifestUrl?: unknown; contact?: unknown; note?: unknown };
        try {
          body = JSON.parse(text);
        } catch {
          return fail(400, "Malformed request.");
        }
        let url: URL;
        try {
          url = new URL(String(body.manifestUrl ?? ""));
        } catch {
          return fail(400, "The manifest URL is not valid.");
        }
        if (url.protocol !== "https:" || url.href.length > 500) {
          return fail(400, "The manifest URL must be https:// (at most 500 characters).");
        }
        const contact = typeof body.contact === "string" ? body.contact.trim().slice(0, 200) : "";
        const note = typeof body.note === "string" ? body.note.trim().slice(0, 1000) : "";
        if (!contact) return fail(400, "Say how DevStation can reach you (email or Telegram).");

        const ip = clientKeyFromRequest(request);
        if (!checkRateLimit(`plugins:${ip}`, PER_IP_PER_HOUR, HOUR)) {
          return fail(429, "Too many submissions from here in the last hour. Try again later.");
        }
        // Today's count, shared by every instance.
        const quota = await takeQuota("plugins", { wallet: await grantedOwner(request), ip });
        if (!quota.ok) return fail(429, quota.message);
        const s = await store();
        if (!s) return fail(503, "Submissions are not set up on this deployment.");
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        try {
          await s.write(
            `${id}.json`,
            JSON.stringify({
              manifestUrl: url.href,
              contact,
              note,
              submittedAt: new Date().toISOString(),
            }),
          );
        } catch {
          return fail(502, "The submission could not be saved. Try again shortly.");
        }
        return Response.json({ ok: true, id });
      },
    },
  },
});
