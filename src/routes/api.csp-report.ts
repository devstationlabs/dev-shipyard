import { createFileRoute } from "@tanstack/react-router";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";

// Where browsers report what the report-only Content-Security-Policy
// (security/frame-headers.ts) would have blocked. Reports are logged in one
// short line each, so the function log shows what an enforced policy must
// still allow; nothing is stored, and nothing from the report is echoed back.
//
// Accepts the legacy application/csp-report body and the Reporting API's
// application/reports+json array.

const MAX_BODY = 8_000;
const PER_IP_PER_MINUTE = 20;

interface Violation {
  directive?: string;
  blocked?: string;
  page?: string;
}

function clip(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  // Path and origin only: query strings can carry tokens.
  try {
    const u = new URL(v);
    return `${u.origin}${u.pathname}`.slice(0, 200);
  } catch {
    return v.slice(0, 80);
  }
}

export function violationsOf(body: unknown): Violation[] {
  const one = (r: Record<string, unknown>): Violation => ({
    directive: clip(r["effective-directive"] ?? r.effectiveDirective ?? r["violated-directive"]),
    blocked: clip(r["blocked-uri"] ?? r.blockedURL),
    page: clip(r["document-uri"] ?? r.documentURL),
  });
  if (Array.isArray(body)) {
    return body
      .slice(0, 10)
      .map((r) => (r && typeof r === "object" ? (r as { body?: unknown }).body : null))
      .filter((b): b is Record<string, unknown> => !!b && typeof b === "object")
      .map(one);
  }
  const legacy = (body as { "csp-report"?: unknown } | null)?.["csp-report"];
  return legacy && typeof legacy === "object" ? [one(legacy as Record<string, unknown>)] : [];
}

export const Route = createFileRoute("/api/csp-report")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!checkRateLimit(`csp:${clientKeyFromRequest(request)}`, PER_IP_PER_MINUTE, 60_000)) {
          return new Response(null, { status: 204 });
        }
        const text = await request.text().catch(() => "");
        if (!text || text.length > MAX_BODY) return new Response(null, { status: 204 });
        let body: unknown;
        try {
          body = JSON.parse(text);
        } catch {
          return new Response(null, { status: 204 });
        }
        for (const v of violationsOf(body)) {
          console.warn(
            `[devstation] csp report-only: ${v.directive ?? "?"} blocked ${v.blocked ?? "?"} on ${v.page ?? "?"}`,
          );
        }
        return new Response(null, { status: 204 });
      },
    },
  },
});
