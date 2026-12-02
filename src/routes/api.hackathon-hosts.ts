import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { currentUser } from "@/lib/users/session.server";
import { userStore } from "@/lib/users/store.server";
import { hackathonStore } from "@/lib/hackathons/store.server";
import { adminEmails, adminList, hostApplicationSchema, isAdmin } from "@/lib/hackathons/hosting";
import {
  HostingError,
  decideRequest,
  isApprovedHost,
  listRequests,
  myRequest,
  submitRequest,
} from "@/lib/hackathons/hosting.server";
import { sendMail } from "@/lib/mail.server";

// Hosting a hackathon on DevStation (lib/hackathons/hosting.ts).
//
// GET  /api/hackathon-hosts            -> { canCreate, isAdmin, request, requests? }
// POST { action: "apply", application }      signed-in account applies to host
// POST { action: "decide", id, approve, note } an admin approves or declines
//
// Admins are HACKATHON_ORGANISERS. Approving an application lets that account
// create and run hackathons and bounties.

const HOUR = 60 * 60_000;

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("apply"), application: z.unknown() }),
  z.object({
    action: z.literal("decide"),
    id: z.string().max(40),
    approve: z.boolean(),
    note: z.string().trim().max(1000).default(""),
  }),
]);

const fail = (status: number, message: string) => Response.json({ ok: false, message }, { status });

export const Route = createFileRoute("/api/hackathon-hosts")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const store = await hackathonStore();
        if (!store) return fail(503, "Hackathon records are not available on this deployment.");
        const user = await currentUser(request);
        if (!user?.emailVerified) {
          return Response.json({ ok: true, canCreate: false, isAdmin: false, request: null });
        }
        const admin = isAdmin(user, adminList(process.env.HACKATHON_ORGANISERS));
        const canCreate = admin || (await isApprovedHost(store, user.id));
        const mine = await myRequest(store, user.id);
        return Response.json(
          {
            ok: true,
            canCreate,
            isAdmin: admin,
            request: mine,
            ...(admin ? { requests: await listRequests(store) } : {}),
          },
          { headers: { "cache-control": "no-store" } },
        );
      },

      POST: async ({ request }) => {
        const store = await hackathonStore();
        if (!store) return fail(503, "Hackathon records are not available on this deployment.");
        const user = await currentUser(request);
        if (!user?.emailVerified) return fail(401, "Sign in to DevStation Hackathons first.");
        if (
          !checkRateLimit(`host:${user.id}`, 20, HOUR) ||
          !checkRateLimit(`host-ip:${clientKeyFromRequest(request)}`, 60, HOUR)
        ) {
          return fail(429, "Too many requests. Try again later.");
        }
        const parsed = actionSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail(400, "That request could not be read.");
        const body = parsed.data;
        const admins = adminList(process.env.HACKATHON_ORGANISERS);
        const now = Date.now();
        try {
          if (body.action === "apply") {
            const app = hostApplicationSchema.safeParse(body.application);
            if (!app.success) return fail(400, app.error.issues[0]?.message ?? "Check the form.");
            const saved = await submitRequest(
              store,
              { id: user.id, email: user.email, name: user.name },
              { ...app.data, contactEmail: app.data.contactEmail || user.email },
              now,
            );
            // Tell the admins; the application is kept whether or not mail goes.
            for (const to of adminEmails(admins)) {
              void sendMail({
                to,
                subject: `New hackathon host application: ${saved.application.organisation}`,
                text: `${saved.name} (${saved.email}) applied to host "${saved.application.eventName}" for ${saved.application.organisation}.\n\nPrize pool: ${saved.application.prizePool}\n\nReview it at https://hackathon.devstation.online/host`,
              }).catch(() => undefined);
            }
            return Response.json({ ok: true, request: saved });
          }

          if (!isAdmin(user, admins))
            return fail(403, "Only DevStation's admins review applications.");
          const users = await userStore();
          const decided = await decideRequest(
            store,
            body.id,
            body.approve,
            user.id,
            body.note,
            now,
            // An application from an account deleted since is refused.
            async (id) => !users || !!(await users.byId(id)),
          );
          void sendMail({
            to: decided.email,
            subject: body.approve
              ? "You can now host hackathons on DevStation"
              : "Your DevStation hackathon application",
            text: body.approve
              ? `Your application to host "${decided.application.eventName}" was approved. Create your hackathon at https://hackathon.devstation.online/new`
              : `Your application to host "${decided.application.eventName}" was not approved this time.${body.note ? `\n\nNote from DevStation: ${body.note}` : ""}`,
          }).catch(() => undefined);
          return Response.json({ ok: true, request: decided });
        } catch (error) {
          if (error instanceof HostingError) return fail(error.status, error.message);
          console.error("hackathon hosts:", error);
          return fail(500, "Could not save that. Try again.");
        }
      },
    },
  },
});
