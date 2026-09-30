import { createFileRoute } from "@tanstack/react-router";
import { randomBytes } from "node:crypto";
import { getAddress, verifyMessage } from "viem";
import { z } from "zod";
import { accountRequest, jsonError } from "@/lib/account/data.server";
import { checkRateLimit } from "@/lib/rateLimit.server";

const addressSchema = z.object({ address: z.string().regex(/^0x[a-fA-F0-9]{40}$/) });
const verifySchema = addressSchema.extend({ challengeId: z.string().uuid(), signature: z.string().regex(/^0x[a-fA-F0-9]{130}$/) });

export const Route = createFileRoute("/api/wallets")({ server: { handlers: {
  GET: async ({ request }) => {
    const ctx = await accountRequest(request);
    if ("error" in ctx) return ctx.error;
    const { data, error } = await ctx.db.from("wallets").select("id,address,chain_family,verified_at").eq("user_id", ctx.user.id).order("verified_at", { ascending: false });
    return ctx.auth.response(error ? jsonError("Wallets could not be loaded", 502) : Response.json({ wallets: data }));
  },
  POST: async ({ request }) => {
    const ctx = await accountRequest(request);
    if ("error" in ctx) return ctx.error;
    if (!checkRateLimit(`wallet-link:${ctx.user.id}`, 12, 60 * 60_000)) return ctx.auth.response(jsonError("Try linking your wallet later", 429));
    const parsed = addressSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return ctx.auth.response(jsonError("Connect an EVM wallet first", 400));
    const address = getAddress(parsed.data.address);
    const nonce = randomBytes(24).toString("hex");
    const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
    const origin = new URL(request.url).origin;
    const message = `Link this wallet to your DevStation account.\n\nSite: ${origin}\nAccount: ${ctx.user.id}\nWallet: ${address}\nNonce: ${nonce}\nExpires: ${expiresAt}\n\nThis signature does not authorize a transaction.`;
    const { data, error } = await ctx.db.from("wallet_link_challenges").insert({
      user_id: ctx.user.id, address: address.toLowerCase(), challenge: message, expires_at: expiresAt,
    }).select("id").single();
    return ctx.auth.response(error || !data ? jsonError("Could not prepare wallet verification", 502) : Response.json({ challengeId: data.id, message }));
  },
  PATCH: async ({ request }) => {
    const ctx = await accountRequest(request);
    if ("error" in ctx) return ctx.error;
    if (!checkRateLimit(`wallet-verify:${ctx.user.id}`, 20, 60 * 60_000)) return ctx.auth.response(jsonError("Try verifying later", 429));
    const parsed = verifySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return ctx.auth.response(jsonError("Invalid wallet verification", 400));
    const address = getAddress(parsed.data.address);
    const { data: challenge } = await ctx.db.from("wallet_link_challenges").select("*").eq("id", parsed.data.challengeId).eq("user_id", ctx.user.id).maybeSingle();
    if (!challenge || challenge.consumed_at || challenge.address !== address.toLowerCase() || new Date(challenge.expires_at).getTime() < Date.now()) {
      return ctx.auth.response(jsonError("The wallet request expired. Try again.", 400));
    }
    const valid = await verifyMessage({ address, message: challenge.challenge, signature: parsed.data.signature as `0x${string}` }).catch(() => false);
    if (!valid) return ctx.auth.response(jsonError("The wallet signature did not match", 403));
    const { data: claimed } = await ctx.db.from("wallet_link_challenges").update({ consumed_at: new Date().toISOString() })
      .eq("id", challenge.id).is("consumed_at", null).gt("expires_at", new Date().toISOString()).select("id").maybeSingle();
    if (!claimed) return ctx.auth.response(jsonError("The wallet request was already used", 409));
    const { data: already } = await ctx.db.from("wallets").select("id,address,verified_at,user_id")
      .eq("chain_family", "evm").eq("address", address.toLowerCase()).maybeSingle();
    if (already && already.user_id !== ctx.user.id) return ctx.auth.response(jsonError("This wallet is already linked to another account", 409));
    const { data: inserted, error } = already ? { data: already, error: null } : await ctx.db.from("wallets").insert({
      user_id: ctx.user.id, address: address.toLowerCase(), chain_family: "evm", verified_at: new Date().toISOString(),
    }).select("id,address,verified_at").single();
    const wallet = inserted;
    if (error || !wallet) return ctx.auth.response(jsonError("This wallet is already linked to another account", 409));
    return ctx.auth.response(Response.json({ wallet }));
  },
} } });
