import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { accountRequest, jsonError, projectRole } from "@/lib/account/data.server";
import { loadProjectSnapshot } from "@/lib/account/project-snapshot.server";

export const Route = createFileRoute("/api/project-files")({ server: { handlers: {
  GET: async ({ request }) => {
    const ctx = await accountRequest(request);
    if ("error" in ctx) return ctx.error;
    const projectId = new URL(request.url).searchParams.get("projectId");
    if (!projectId || !z.string().uuid().safeParse(projectId).success) return ctx.auth.response(jsonError("Invalid project", 400));
    if (!await projectRole(ctx.db, ctx.user, projectId)) return ctx.auth.response(jsonError("Project unavailable", 404));
    try {
      const files = await loadProjectSnapshot(ctx.db, projectId);
      return ctx.auth.response(Response.json({ files: files ?? {} }, { headers: { "cache-control": "private, no-store" } }));
    } catch { return ctx.auth.response(jsonError("Project files could not be loaded", 502)); }
  },
} } });
