import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { accountRequest, conversationRole, jsonError } from "@/lib/account/data.server";

export const Route = createFileRoute("/api/messages")({
  server: { handlers: {
    GET: async ({ request }) => {
      const ctx = await accountRequest(request);
      if ("error" in ctx) return ctx.error;
      const conversationId = new URL(request.url).searchParams.get("conversationId");
      if (!conversationId || !z.string().uuid().safeParse(conversationId).success) return ctx.auth.response(jsonError("Invalid conversation", 400));
      if (!await conversationRole(ctx.db, ctx.user, conversationId)) return ctx.auth.response(jsonError("Conversation unavailable", 404));
      const { data, error } = await ctx.db.from("messages").select("id,role,content,created_at")
        .eq("conversation_id", conversationId).order("created_at", { ascending: true }).limit(200);
      return ctx.auth.response(error ? jsonError("Could not load messages", 502) : Response.json({ messages: data }));
    },
  } },
});
