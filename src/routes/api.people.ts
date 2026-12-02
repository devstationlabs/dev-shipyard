import { createFileRoute } from "@tanstack/react-router";
import { publicView, type PublicView } from "@/lib/users/model";
import { userStore } from "@/lib/users/store.server";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { inChunks } from "@/lib/hackathons/retry.server";

// GET /api/people?ids=u_a,u_b,…  -> { profiles: { [id]: PublicView | null } }
//
// Several public profiles in one request, for lists of people (participants,
// teams, judges, comments). The same answer /api/auth?user=<id> gives for
// one: null for an account that does not exist (deleted, or never
// confirmed). Ids that are not account ids are left out.

export const PEOPLE_MAX = 50;
const ACCOUNT_ID = /^u_[a-z0-9]{4,40}$/;

export const Route = createFileRoute("/api/people")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!checkRateLimit(`people:${clientKeyFromRequest(request)}`, 600, 15 * 60_000))
          return Response.json({ error: "Too many requests. Wait a minute." }, { status: 429 });
        const raw = new URL(request.url).searchParams.get("ids") ?? "";
        const ids = [...new Set(raw.split(",").filter((id) => ACCOUNT_ID.test(id)))];
        if (ids.length > PEOPLE_MAX)
          return Response.json(
            { error: `Ask for at most ${PEOPLE_MAX} people at a time.` },
            { status: 400 },
          );
        const store = await userStore();
        if (!store) return Response.json({ error: "Accounts are not available." }, { status: 503 });
        const profiles: Record<string, PublicView | null> = {};
        await inChunks(ids, 10, async (id) => {
          const user = await store.byId(id);
          profiles[id] = user && user.emailVerified ? publicView(user) : null;
        });
        return Response.json({ profiles });
      },
    },
  },
});
