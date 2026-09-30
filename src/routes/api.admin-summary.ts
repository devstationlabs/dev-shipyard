import { createFileRoute } from "@tanstack/react-router";
import { accountRequest, jsonError } from "@/lib/account/data.server";

export const Route = createFileRoute("/api/admin-summary")({ server: { handlers: {
  GET: async ({ request }) => {
    const ctx = await accountRequest(request);
    if ("error" in ctx) return ctx.error;
    const { data: admin } = await ctx.db.from("admin_users").select("user_id").eq("user_id", ctx.user.id).maybeSingle();
    if (!admin) return ctx.auth.response(jsonError("Admin access required", 403));
    const { data, error } = await ctx.auth.client.rpc("admin_product_metrics");
    return ctx.auth.response(error ? jsonError("Metrics could not be loaded", 502) : Response.json({ metrics: data }, { headers: { "cache-control": "private, no-store" } }));
  },
} } });
