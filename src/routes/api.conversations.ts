import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { accountRequest, conversationRole, jsonError, projectRole } from "@/lib/account/data.server";

const createSchema = z.object({ projectId: z.string().uuid().nullable().default(null), title: z.string().trim().min(1).max(160).default("New conversation") });
const updateSchema = z.object({ id: z.string().uuid(), title: z.string().trim().min(1).max(160).optional(), archived: z.boolean().optional() });

export const Route = createFileRoute("/api/conversations")({
  server: { handlers: {
    GET: async ({ request }) => {
      const ctx = await accountRequest(request);
      if ("error" in ctx) return ctx.error;
      const url = new URL(request.url);
      const projectId = url.searchParams.get("projectId");
      const queryText = url.searchParams.get("q")?.trim().slice(0, 100) || "";
      if (projectId && !z.string().uuid().safeParse(projectId).success) return ctx.auth.response(jsonError("Invalid project", 400));
      let query = ctx.auth.client.from("conversations").select("id,project_id,title,created_at,updated_at").is("archived_at", null).order("updated_at", { ascending: false }).limit(100);
      if (projectId) query = query.eq("project_id", projectId);
      if (queryText) query = query.ilike("title", `%${queryText}%`);
      const { data, error } = await query;
      return ctx.auth.response(error ? jsonError("Could not load conversations", 502) : Response.json({ conversations: data }));
    },
    POST: async ({ request }) => {
      const ctx = await accountRequest(request);
      if ("error" in ctx) return ctx.error;
      const parsed = createSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return ctx.auth.response(jsonError("Invalid conversation", 400));
      if (parsed.data.projectId && !await projectRole(ctx.db, ctx.user, parsed.data.projectId)) return ctx.auth.response(jsonError("Project unavailable", 403));
      const { data, error } = await ctx.db.from("conversations").insert({ owner_id: ctx.user.id, project_id: parsed.data.projectId, title: parsed.data.title }).select("*").single();
      return ctx.auth.response(error ? jsonError("Could not create conversation", 502) : Response.json({ conversation: data }, { status: 201 }));
    },
    PATCH: async ({ request }) => {
      const ctx = await accountRequest(request);
      if ("error" in ctx) return ctx.error;
      const parsed = updateSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return ctx.auth.response(jsonError("Invalid conversation update", 400));
      const access = await conversationRole(ctx.db, ctx.user, parsed.data.id);
      if (!access || access.conversation.owner_id !== ctx.user.id) return ctx.auth.response(jsonError("Conversation unavailable", 403));
      const { id, archived, ...changes } = parsed.data;
      const { data, error } = await ctx.db.from("conversations").update({ ...changes, ...(archived !== undefined ? { archived_at: archived ? new Date().toISOString() : null } : {}), updated_at: new Date().toISOString() }).eq("id", id).select("*").single();
      return ctx.auth.response(error ? jsonError("Could not update conversation", 502) : Response.json({ conversation: data }));
    },
  } },
});
