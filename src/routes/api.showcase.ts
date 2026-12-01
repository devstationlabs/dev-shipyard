import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { CLAIM_COOKIE, openClaims, ownerOf, readCookie } from "@/lib/agent-access/claims.server";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { appsOf, setShowcase, showcaseApps } from "@/lib/records/apps.server";

// The showcase of live apps built with DevStation.
//
// GET  /api/showcase            -> { apps }  apps their owners chose to show
// GET  /api/showcase?mine=1     -> { apps }  the signed-in wallet's published apps
// POST /api/showcase  { url, show, tagline? }  show or hide one of your apps
//
// Only the wallet that published an app can show it (records/apps.server).

const bodySchema = z.object({
  url: z.string().url().max(300),
  show: z.boolean(),
  tagline: z.string().max(200).optional(),
});

function owner(request: Request): string | null {
  const o = ownerOf(openClaims(readCookie(request.headers.get("cookie"), CLAIM_COOKIE)));
  return o && /^0x[0-9a-f]{40}$/i.test(o) ? o.toLowerCase() : null;
}

const fail = (status: number, message: string) => Response.json({ ok: false, message }, { status });

export const Route = createFileRoute("/api/showcase")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (new URL(request.url).searchParams.get("mine") === "1") {
          const me = owner(request);
          if (!me) return fail(401, "Connect a wallet and sign once.");
          const apps = await appsOf(me);
          return apps
            ? Response.json({
                ok: true,
                apps: apps.map((a) => ({ url: a.url, showcase: a.showcase, tagline: a.tagline })),
              })
            : fail(503, "App records are not available on this deployment.");
        }
        const apps = await showcaseApps();
        if (!apps) return fail(503, "App records are not available on this deployment.");
        return Response.json(
          { ok: true, apps },
          { headers: { "cache-control": "public, max-age=60" } },
        );
      },
      POST: async ({ request }) => {
        const me = owner(request);
        if (!me) return fail(401, "Connect a wallet and sign once.");
        if (!checkRateLimit(`showcase:${clientKeyFromRequest(request)}`, 60, 60 * 60 * 1000)) {
          return fail(429, "Too many changes. Try again later.");
        }
        const parsed = bodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail(400, "Malformed request.");
        const result = await setShowcase(
          me,
          { url: parsed.data.url },
          parsed.data.show,
          parsed.data.tagline,
        );
        if (result === "ok") return Response.json({ ok: true });
        if (result === "not_owner") return fail(403, "Only the wallet that published it can.");
        if (result === "not_found") {
          return fail(404, "DevStation has no record of this app. Publish it again first.");
        }
        return fail(503, "App records are not available on this deployment.");
      },
    },
  },
});
