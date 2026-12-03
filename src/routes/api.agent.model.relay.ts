import { createFileRoute } from "@tanstack/react-router";
import { passFromRequest } from "@/lib/db/turn-token.server";
import {
  cancelRelay,
  pollRelay,
  relayStore,
  runRelay,
} from "@/lib/coding-agent/model-relay.server";
import { checkRateLimit } from "@/lib/rateLimit.server";

// The relay's two sides (lib/coding-agent/model-relay.server.ts):
//
//   POST   the background function agent-model-background runs a queued
//          call here. Signed by this server; anything else is refused.
//   GET    ?id=…&from=n  a sandbox collects a call's lines, with its pass.
//   DELETE ?id=…         a sandbox stops a call whose turn was cancelled.

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "cache-control": "no-store" } });

export const Route = createFileRoute("/api/agent/model/relay")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const body = (await request.json().catch(() => null)) as {
          id?: unknown;
          sig?: unknown;
        } | null;
        const store = await relayStore();
        if (!store || typeof body?.id !== "string") return json({ ok: false }, 400);
        const outcome = await runRelay(body.id, body.sig, store);
        if (outcome === "refused") return json({ ok: false }, 401);
        return json({ ok: true, outcome });
      },
      GET: async ({ request }) => {
        const pass = passFromRequest(request);
        if (!pass)
          return json({ ok: false, message: "This turn's pass is missing or has expired." }, 401);
        if (!(await checkRateLimit(`model-relay:${pass.owner}`, 3000, 10 * 60_000))) {
          return json({ ok: false, message: "Too many requests. Wait a moment." }, 429);
        }
        const url = new URL(request.url);
        const id = url.searchParams.get("id") ?? "";
        const from = Math.max(0, Number.parseInt(url.searchParams.get("from") ?? "0", 10) || 0);
        const store = await relayStore();
        if (!store) return json({ ok: false, message: "The model relay is not available." }, 503);
        const poll = await pollRelay(id, pass.owner, from, store).catch(() => undefined);
        if (poll === undefined) {
          return json({ ok: false, message: "The model relay could not be read just now." }, 503);
        }
        if (!poll) return json({ ok: false, message: "No such model call." }, 404);
        return json({ ok: true, ...poll });
      },
      DELETE: async ({ request }) => {
        const pass = passFromRequest(request);
        if (!pass) return json({ ok: false }, 401);
        const id = new URL(request.url).searchParams.get("id") ?? "";
        const store = await relayStore();
        if (!store) return json({ ok: false }, 503);
        const ok = await cancelRelay(id, pass.owner, store).catch(() => false);
        return json({ ok }, ok ? 200 : 404);
      },
    },
  },
});
