import { createFileRoute } from "@tanstack/react-router";
import { currentUser } from "@/lib/users/session.server";
import type { User } from "@/lib/users/model";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { hackathonStore } from "@/lib/hackathons/store.server";
import { EVENT_ID } from "@/lib/hackathons/model";
import { draftRequestSchema } from "@/lib/hackathons/submission-drafts";
import { discardDraft, readDraft, saveDraft } from "@/lib/hackathons/submission-drafts.server";

// Saved progress on a hackathon submission (lib/hackathons/submission-drafts.ts).
//
// GET  /api/submission-drafts?id=<event>            -> { draft, savedAt } | { draft: null }
// POST /api/submission-drafts { action: "save", id, draft }  -> { savedAt }
// POST /api/submission-drafts { action: "discard", id }
//
// Always the signed-in account's own drafts (session cookie). Cross-site POSTs
// are refused before any route runs (server.ts, csrf.server.ts).

const HOUR = 60 * 60_000;
const fail = (status: number, message: string) => Response.json({ ok: false, message }, { status });
const NO_STORE = () => fail(503, "Drafts are not available on this deployment.");
const PRIVATE = { "cache-control": "no-store" };

async function actorOf(request: Request): Promise<User | null> {
  const user = await currentUser(request);
  return user?.emailVerified ? user : null;
}

export const Route = createFileRoute("/api/submission-drafts")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const actor = await actorOf(request);
        if (!actor) return fail(401, "Sign in to see your drafts.");
        if (!checkRateLimit(`drafts:get:${actor.id}`, 600, HOUR))
          return fail(429, "Too many requests. Try again later.");
        const id = new URL(request.url).searchParams.get("id") ?? "";
        if (!EVENT_ID.test(id)) return fail(400, "Name the hackathon.");
        const store = await hackathonStore();
        if (!store) return NO_STORE();
        try {
          const saved = await readDraft(store, actor.id, id);
          return Response.json(
            { ok: true, draft: saved?.draft ?? null, savedAt: saved?.savedAt ?? null },
            { headers: PRIVATE },
          );
        } catch (error) {
          console.error("submission-drafts get:", error);
          return fail(500, "Could not load your draft. Try again.");
        }
      },

      POST: async ({ request }) => {
        const actor = await actorOf(request);
        if (!actor) return fail(401, "Sign in to DevStation Hackathons first.");
        if (
          !checkRateLimit(`drafts:post:${actor.id}`, 400, HOUR) ||
          !checkRateLimit(`drafts:post-ip:${clientKeyFromRequest(request)}`, 800, HOUR)
        )
          return fail(429, "Too many saves. Try again later.");
        const parsed = draftRequestSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail(400, "That draft could not be read.");
        const store = await hackathonStore();
        if (!store) return NO_STORE();
        try {
          if (parsed.data.action === "discard") {
            await discardDraft(store, actor.id, parsed.data.id);
            return Response.json({ ok: true }, { headers: PRIVATE });
          }
          const saved = await saveDraft(store, actor.id, parsed.data.id, parsed.data.draft);
          return Response.json({ ok: true, savedAt: saved?.savedAt ?? null }, { headers: PRIVATE });
        } catch (error) {
          console.error("submission-drafts post:", error);
          return fail(500, "Could not save your draft. Try again.");
        }
      },
    },
  },
});
