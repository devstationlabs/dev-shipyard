import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { currentUser } from "@/lib/users/session.server";
import type { User } from "@/lib/users/model";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { hackathonStore } from "@/lib/hackathons/store.server";
import { markNotesRead, notificationsFor } from "@/lib/hackathons/notifications.server";
import { NOTE_ID } from "@/lib/hackathons/notifications";

// The bell in the hackathon app's header (lib/hackathons/notifications.ts).
//
// GET  /api/notifications                      -> { items, unread }  signed in
// POST /api/notifications { action: "read" }            mark all read
// POST /api/notifications { action: "read", id }        mark one read
//                                              -> { items, unread }
//
// Always the signed-in account's own (session cookie), never one named in
// the request. Cross-site POSTs are refused before any route runs
// (server.ts, csrf.server.ts).

const HOUR = 60 * 60_000;

const actionSchema = z.object({
  action: z.literal("read"),
  id: z.string().regex(NOTE_ID).optional(),
});

const fail = (status: number, message: string) => Response.json({ ok: false, message }, { status });
const NO_STORE = () => fail(503, "Notifications are not available on this deployment.");
const PRIVATE = { "cache-control": "no-store" };

async function actorOf(request: Request): Promise<User | null> {
  const user = await currentUser(request);
  return user?.emailVerified ? user : null;
}

export const Route = createFileRoute("/api/notifications")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const actor = await actorOf(request);
        if (!actor) return fail(401, "Sign in to see your notifications.");
        if (
          !checkRateLimit(`notes:get:${actor.id}`, 600, HOUR) ||
          !checkRateLimit(`notes:get-ip:${clientKeyFromRequest(request)}`, 1200, HOUR)
        )
          return fail(429, "Too many requests. Try again later.");
        const store = await hackathonStore();
        if (!store) return NO_STORE();
        try {
          const list = await notificationsFor(store, actor);
          return Response.json({ ok: true, ...list }, { headers: PRIVATE });
        } catch (error) {
          console.error("notifications:", error);
          return fail(500, "Could not load your notifications. Try again.");
        }
      },

      POST: async ({ request }) => {
        const actor = await actorOf(request);
        if (!actor) return fail(401, "Sign in to DevStation Hackathons first.");
        if (
          !checkRateLimit(`notes:post:${actor.id}`, 300, HOUR) ||
          !checkRateLimit(`notes:post-ip:${clientKeyFromRequest(request)}`, 600, HOUR)
        )
          return fail(429, "Too many changes. Try again later.");
        const store = await hackathonStore();
        if (!store) return NO_STORE();
        const parsed = actionSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail(400, "That request could not be read.");
        try {
          const which = parsed.data.id ?? "all";
          // "All" is everything listed now, even an item stamped a moment
          // ahead of this server's clock by another instance.
          const newest =
            which === "all" ? ((await notificationsFor(store, actor)).items[0]?.at ?? 0) : 0;
          await markNotesRead(store, actor.id, which, Math.max(Date.now(), newest));
          const list = await notificationsFor(store, actor);
          return Response.json({ ok: true, ...list }, { headers: PRIVATE });
        } catch (error) {
          console.error("notifications:", error);
          return fail(500, "Could not save that. Try again.");
        }
      },
    },
  },
});
