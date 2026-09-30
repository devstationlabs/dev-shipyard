import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { accountRequest, jsonError } from "@/lib/account/data.server";
import { readDeploymentDetails, type RecordedDeployment } from "@/lib/account/deployment-details.server";

export const Route = createFileRoute("/api/deployment-details")({ server: { handlers: {
  GET: async ({ request }) => {
    const ctx = await accountRequest(request);
    if ("error" in ctx) return ctx.error;
    const id = new URL(request.url).searchParams.get("id");
    if (!id || !z.string().uuid().safeParse(id).success) return ctx.auth.response(jsonError("Invalid deployment", 400));
    // User-scoped client applies the deployment RLS policy, including project membership.
    const { data: deployment } = await ctx.auth.client.from("deployments")
      .select("chain_id,tx_hash,contract_address,metadata").eq("id", id).maybeSingle();
    if (!deployment) return ctx.auth.response(jsonError("Deployment unavailable", 404));
    try {
      const details = await readDeploymentDetails(deployment as RecordedDeployment);
      return ctx.auth.response(Response.json({ details }, { headers: { "cache-control": "private, no-store" } }));
    } catch {
      return ctx.auth.response(jsonError("The network could not provide transaction details right now", 502));
    }
  },
} } });
