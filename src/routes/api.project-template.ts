import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { accountRequest, jsonError } from "@/lib/account/data.server";
import { saveProjectSnapshot } from "@/lib/account/project-snapshot.server";
import { TEMPLATES } from "@/lib/data/templates";

export const Route = createFileRoute("/api/project-template")({ server: { handlers: {
  POST: async ({ request }) => {
    const ctx = await accountRequest(request);
    if ("error" in ctx) return ctx.error;
    const parsed = z.object({ templateId: z.string().min(1).max(80) }).safeParse(await request.json().catch(() => null));
    if (!parsed.success) return ctx.auth.response(jsonError("Choose a template", 400));
    const template = TEMPLATES.find((item) => item.id === parsed.data.templateId && item.verified);
    if (!template) return ctx.auth.response(jsonError("Template unavailable", 404));
    const { data: templateRow, error: templateError } = await ctx.db.from("templates").upsert({
      slug: template.id, title: template.displayName || template.name, description: template.description,
      kind: "contract", version: template.version, is_public: true,
    }, { onConflict: "slug" }).select("id").single();
    if (templateError || !templateRow) return ctx.auth.response(jsonError("Template could not be prepared", 502));
    const { data: project, error } = await ctx.db.from("projects").insert({
      owner_id: ctx.user.id, title: template.displayName || template.name, description: template.description,
      kind: "contract", source_kind: "template",
    }).select("id").single();
    if (error || !project) return ctx.auth.response(jsonError("Project could not be created", 502));
    try { await saveProjectSnapshot(ctx.db, project.id, { [`${template.name}.sol`]: template.solidity }); }
    catch { await ctx.db.from("projects").delete().eq("id", project.id); return ctx.auth.response(jsonError("Template source could not be saved", 502)); }
    const { data: conversation } = await ctx.db.from("conversations").insert({ owner_id: ctx.user.id, project_id: project.id, title: `Starting with ${template.displayName || template.name}` }).select("id").single();
    if (conversation) await ctx.db.from("messages").insert({ conversation_id: conversation.id, role: "assistant",
      content: `You're starting with the ${template.displayName || template.name} template. What do you want to build or change?` });
    await ctx.db.from("template_usage").insert({ template_id: templateRow.id, project_id: project.id, user_id: ctx.user.id });
    await ctx.db.from("usage_events").insert({ user_id: ctx.user.id, project_id: project.id, event_name: "project_created", properties: { source: "template", template: template.id } });
    return ctx.auth.response(Response.json({ projectId: project.id, conversationId: conversation?.id ?? null }, { status: 201 }));
  },
} } });
