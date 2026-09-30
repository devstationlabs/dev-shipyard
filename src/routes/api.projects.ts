import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { accountRequest, jsonError, projectRole } from "@/lib/account/data.server";

const createSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().max(2000).default(""),
  kind: z.enum(["general", "application", "contract", "repository"]).default("general"),
  network: z.string().max(80).optional(),
});
const updateSchema = z.object({
  id: z.string().uuid(),
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().max(2000).optional(),
  archived: z.boolean().optional(),
});

export const Route = createFileRoute("/api/projects")({
  server: { handlers: {
    GET: async ({ request }) => {
      const ctx = await accountRequest(request);
      if ("error" in ctx) return ctx.error;
      // The user-scoped client applies RLS to owned and shared projects.
      const { data, error } = await ctx.auth.client.from("projects").select("id,title,description,kind,network,github_repo,created_at,updated_at")
        .is("archived_at", null).order("updated_at", { ascending: false }).limit(100);
      return ctx.auth.response(error ? jsonError("Could not load projects", 502) : Response.json({ projects: data }));
    },
    POST: async ({ request }) => {
      const ctx = await accountRequest(request);
      if ("error" in ctx) return ctx.error;
      const parsed = createSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return ctx.auth.response(jsonError("Provide a project name", 400));
      const { data, error } = await ctx.db.from("projects").insert({ ...parsed.data, owner_id: ctx.user.id }).select("*").single();
      if (error) return ctx.auth.response(jsonError("Could not create the project", 502));
      await ctx.db.from("usage_events").insert({ user_id: ctx.user.id, project_id: data.id, event_name: "project_created" });
      return ctx.auth.response(Response.json({ project: data }, { status: 201 }));
    },
    PATCH: async ({ request }) => {
      const ctx = await accountRequest(request);
      if ("error" in ctx) return ctx.error;
      const parsed = updateSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) return ctx.auth.response(jsonError("Invalid project update", 400));
      if (await projectRole(ctx.db, ctx.user, parsed.data.id) !== "owner") return ctx.auth.response(jsonError("Only the owner can change this project", 403));
      const { id, archived, ...changes } = parsed.data;
      const { data, error } = await ctx.db.from("projects").update({ ...changes, ...(archived !== undefined ? { archived_at: archived ? new Date().toISOString() : null } : {}), updated_at: new Date().toISOString() })
        .eq("id", id).select("*").single();
      return ctx.auth.response(error ? jsonError("Could not update the project", 502) : Response.json({ project: data }));
    },
  } },
});
