import { createFileRoute } from "@tanstack/react-router";
import { createPublicClient, fallback, http } from "viem";
import { z } from "zod";
import { SUPPORTED_CHAINS } from "@/lib/chains";
import { accountRequest, jsonError, projectRole } from "@/lib/account/data.server";
import { checkRateLimit } from "@/lib/rateLimit.server";

const recordSchema = z.object({
  projectId: z.string().uuid().optional(), chainId: z.number().int(), txHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
  contractName: z.string().max(120).optional(),
  abi: z.array(z.record(z.unknown())).max(300).optional(),
});

export const Route = createFileRoute("/api/deployments")({ server: { handlers: {
  GET: async ({ request }) => {
    const ctx = await accountRequest(request);
    if ("error" in ctx) return ctx.error;
    const projectId = new URL(request.url).searchParams.get("projectId");
    if (projectId && (!z.string().uuid().safeParse(projectId).success || !await projectRole(ctx.db, ctx.user, projectId))) {
      return ctx.auth.response(jsonError("Project unavailable", 404));
    }
    let query = ctx.auth.client.from("deployments").select("id,project_id,chain_id,environment,kind,status,contract_address,tx_hash,verification_url,created_at")
      .order("created_at", { ascending: false }).limit(100);
    if (projectId) query = query.eq("project_id", projectId);
    const { data, error } = await query;
    return ctx.auth.response(error ? jsonError("Deployments could not be loaded", 502) : Response.json({ deployments: data }));
  },
  POST: async ({ request }) => {
    const ctx = await accountRequest(request);
    if ("error" in ctx) return ctx.error;
    const parsed = recordSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return ctx.auth.response(jsonError("Invalid deployment details", 400));
    if (!checkRateLimit(`deployment-record:${ctx.user.id}`, 60, 60 * 60_000))
      return ctx.auth.response(jsonError("Too many deployment checks. Try again later.", 429));
    const { projectId, chainId, txHash } = parsed.data;
    if (parsed.data.abi && JSON.stringify(parsed.data.abi).length > 200_000)
      return ctx.auth.response(jsonError("Contract interface is too large", 413));
    if (projectId) {
      const role = await projectRole(ctx.db, ctx.user, projectId);
      if (role !== "owner" && role !== "editor") return ctx.auth.response(jsonError("Project access required", 403));
    }
    const chain = SUPPORTED_CHAINS.find((candidate) => candidate.id === chainId);
    if (!chain) return ctx.auth.response(jsonError("Unsupported network", 400));
    const client = createPublicClient({ chain, transport: fallback(chain.rpcUrls.default.http.map((url) => http(url, { timeout: 12_000 }))) });
    const receipt = await client.getTransactionReceipt({ hash: txHash as `0x${string}` }).catch(() => null);
    if (!receipt || receipt.status !== "success" || !receipt.contractAddress) {
      return ctx.auth.response(jsonError("This contract deployment is not confirmed on the selected network", 409));
    }
    const { data: wallet } = await ctx.db.from("wallets").select("id").eq("user_id", ctx.user.id).eq("address", receipt.from.toLowerCase()).maybeSingle();
    if (!wallet) return ctx.auth.response(jsonError("Link the wallet that deployed this contract to your account", 403));
    const { data: existing } = await ctx.db.from("deployments").select("*").eq("chain_id", chainId).eq("tx_hash", txHash.toLowerCase()).maybeSingle();
    if (existing) {
      if (existing.user_id !== ctx.user.id) return ctx.auth.response(jsonError("Deployment already recorded", 409));
      if (projectId && !existing.project_id) {
        const { data: attached, error } = await ctx.db.from("deployments").update({ project_id: projectId })
          .eq("id", existing.id).eq("user_id", ctx.user.id).is("project_id", null).select("*").single();
        if (error || !attached) return ctx.auth.response(jsonError("Deployment could not be attached to the project", 502));
        return ctx.auth.response(Response.json({ deployment: attached }));
      }
      return ctx.auth.response(Response.json({ deployment: existing }));
    }
    const environment = chain.testnet ? "testnet" : "mainnet";
    const { data, error } = await ctx.db.from("deployments").insert({
      project_id: projectId ?? null, user_id: ctx.user.id, wallet_id: wallet.id, chain_id: chainId,
      environment, kind: "contract", status: "confirmed", contract_address: receipt.contractAddress.toLowerCase(),
      tx_hash: txHash.toLowerCase(), metadata: {
        blockNumber: receipt.blockNumber.toString(),
        ...(parsed.data.contractName ? { contractName: parsed.data.contractName } : {}),
        ...(parsed.data.abi ? { abi: parsed.data.abi } : {}),
      },
    }).select("*").single();
    if (error || !data) return ctx.auth.response(jsonError("Deployment could not be recorded", 502));
    await ctx.db.from("usage_events").insert({ user_id: ctx.user.id, project_id: projectId ?? null, event_name: "deployment_confirmed", properties: { chainId } });
    return ctx.auth.response(Response.json({ deployment: data }, { status: 201 }));
  },
} } });
