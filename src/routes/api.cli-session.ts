import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { accountRequest, conversationRole, jsonError, projectRole } from "@/lib/account/data.server";

const updateSchema = z.object({ id: z.string().uuid(), projectId: z.string().uuid().nullable(), conversationId: z.string().uuid().nullable() });

export const Route = createFileRoute("/api/cli-session")({ server: { handlers: {
  POST: async ({ request }) => {
    const ctx = await accountRequest(request);
    if ("error" in ctx) return ctx.error;
    const parsed = z.object({ deviceName: z.string().max(100).optional() }).safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) return ctx.auth.response(jsonError("Invalid device name", 400));
    const { data, error } = await ctx.db.from("cli_sessions").insert({ user_id: ctx.user.id, device_name: parsed.data.deviceName || "DevStation CLI" }).select("id").single();
    return ctx.auth.response(error ? jsonError("CLI session could not be saved", 502) : Response.json({ id: data.id }, { status: 201 }));
  },
  PATCH: async ({ request }) => {
    const ctx = await accountRequest(request);
    if ("error" in ctx) return ctx.error;
    const parsed = updateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return ctx.auth.response(jsonError("Invalid CLI session", 400));
    const { id, projectId, conversationId } = parsed.data;
    if (projectId && !await projectRole(ctx.db, ctx.user, projectId)) return ctx.auth.response(jsonError("Project unavailable", 403));
    if (conversationId) {
      const access = await conversationRole(ctx.db, ctx.user, conversationId);
      if (!access || access.conversation.project_id !== projectId) return ctx.auth.response(jsonError("Conversation unavailable", 403));
    }
    const { data, error } = await ctx.db.from("cli_sessions").update({ project_id: projectId, conversation_id: conversationId, last_seen_at: new Date().toISOString() })
      .eq("id", id).eq("user_id", ctx.user.id).is("revoked_at", null).select("id").maybeSingle();
    return ctx.auth.response(error || !data ? jsonError("CLI session unavailable", 404) : Response.json({ ok: true }));
  },
  DELETE: async ({ request }) => {
    const ctx = await accountRequest(request);
    if ("error" in ctx) return ctx.error;
    const id = new URL(request.url).searchParams.get("id");
    if (!id || !z.string().uuid().safeParse(id).success) return ctx.auth.response(jsonError("Invalid CLI session", 400));
    await ctx.db.from("cli_sessions").update({ revoked_at: new Date().toISOString() }).eq("id", id).eq("user_id", ctx.user.id);
    return ctx.auth.response(Response.json({ ok: true }));
  },
} } });
