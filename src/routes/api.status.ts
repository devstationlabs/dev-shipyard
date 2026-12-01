import { createFileRoute } from "@tanstack/react-router";
import { readStatus, type StatusReport } from "@/lib/records/status.server";

// GET /api/status            -> the status report (always 200)
// GET /api/status?strict=1   -> 503 when anything is down, low or used up,
//                               for an uptime monitor to alert on.
//
// Cached for 30 s: it reads two chains and two wallet balances, and a monitor
// polling every minute must not add load.

const CACHE_MS = 30_000;
let cached: { at: number; report: StatusReport } | null = null;

export const Route = createFileRoute("/api/status")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!cached || Date.now() - cached.at > CACHE_MS) {
          cached = { at: Date.now(), report: await readStatus() };
        }
        const strict = new URL(request.url).searchParams.get("strict") === "1";
        return Response.json(cached.report, {
          status: strict && !cached.report.ok ? 503 : 200,
          headers: { "cache-control": "public, max-age=30" },
        });
      },
    },
  },
});
