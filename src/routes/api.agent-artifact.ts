import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { accountRequest, conversationRole, jsonError } from "@/lib/account/data.server";

export const Route = createFileRoute("/api/agent-artifact")({
  server: { handlers: {
    GET: async ({ request }) => {
      const ctx = await accountRequest(request);
      if ("error" in ctx) return ctx.error;
      const id = new URL(request.url).searchParams.get("sessionId");
      if (!id || !z.string().uuid().safeParse(id).success) return ctx.auth.response(jsonError("Invalid session", 400));
      const { data: session } = await ctx.db.from("agent_sessions").select("conversation_id,project_id,runner_id,plan").eq("id", id).maybeSingle();
      if (!session || !await conversationRole(ctx.db, ctx.user, session.conversation_id)) return ctx.auth.response(jsonError("Session unavailable", 404));
      if (!session.runner_id || !(session.plan as { needsPreview?: boolean } | null)?.needsPreview) return ctx.auth.response(jsonError("This task has no preview", 404));
      const { data: project } = session.project_id ? await ctx.db.from("projects").select("owner_id").eq("id", session.project_id).maybeSingle() : { data: null };
      const base = process.env.RUNNER_URL?.replace(/\/+$/, "");
      const key = process.env.RUNNER_TOKEN;
      if (!base || !key) return ctx.auth.response(jsonError("Preview is unavailable", 503));
      const response = await fetch(`${base}/agent/workspaces/${encodeURIComponent(session.runner_id)}/preview`, {
        headers: { authorization: `Bearer ${key}`, "x-devstation-owner": `account:${project?.owner_id || ctx.user.id}` },
      }).catch(() => null);
      if (!response?.ok) return ctx.auth.response(jsonError("Preview is still building", 404));
      const body = await response.text();
      return ctx.auth.response(new Response(body, { headers: { "content-type": "application/json", "cache-control": "private, no-store" } }));
    },
  } },
});
