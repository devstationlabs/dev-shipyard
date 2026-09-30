import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { accountRequest, jsonError } from "@/lib/account/data.server";
import { safeProjectFiles, saveProjectSnapshot } from "@/lib/account/project-snapshot.server";
import { runner } from "@/lib/agent/runner.server";
import { checkRateLimit } from "@/lib/rateLimit.server";

const importSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("github"), repo: z.string().trim().regex(/^(?:https:\/\/github\.com\/)?[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?$/), title: z.string().trim().min(1).max(160).optional() }),
  z.object({ kind: z.literal("files"), files: z.record(z.string()), title: z.string().trim().min(1).max(160) }),
]);

export const Route = createFileRoute("/api/project-import")({ server: { handlers: {
  POST: async ({ request }) => {
    const ctx = await accountRequest(request);
    if ("error" in ctx) return ctx.error;
    if (!checkRateLimit(`project-import:${ctx.user.id}`, 10, 60 * 60_000)) return ctx.auth.response(jsonError("Try importing later", 429));
    if (Number(request.headers.get("content-length") || 0) > 10_000_000) return ctx.auth.response(jsonError("The project is too large to import here", 413));
    const parsed = importSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return ctx.auth.response(jsonError("Choose a public GitHub repository or project files", 400));
    const input = parsed.data;
    const supplied = input.kind === "files" ? safeProjectFiles(input.files) : null;
    if (supplied && (!Object.keys(supplied).length || Object.keys(supplied).length > 1000 || Buffer.byteLength(JSON.stringify(supplied)) > 10_000_000)) {
      return ctx.auth.response(jsonError("Select up to 1,000 source files totaling less than 10 MB", 400));
    }
    const source = input.kind === "github" ? { kind: "github", repo: input.repo } : { kind: "files", files: supplied };
    const created = await runner("/agent/workspaces", ctx.user.id, { method: "POST", body: JSON.stringify({ source }) });
    if (!created.ok || !created.workspace) return ctx.auth.response(jsonError(created.message || "The repository could not be imported", created.status || 502));
    const workspaceId = created.workspace.id;
    const downloaded = await runner(`/agent/workspaces/${encodeURIComponent(workspaceId)}/files`, ctx.user.id);
    if (!downloaded.ok || !downloaded.files) return ctx.auth.response(jsonError("Imported files could not be read", 502));
    const files = safeProjectFiles(downloaded.files);
    if (!Object.keys(files).length) return ctx.auth.response(jsonError("No safe source files were found in that project", 400));
    const title = input.title || (input.kind === "github" ? input.repo.replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "") : "Imported project");
    const { data: project, error } = await ctx.db.from("projects").insert({
      owner_id: ctx.user.id, title, kind: "repository", source_kind: input.kind,
      github_repo: input.kind === "github" ? input.repo : null,
    }).select("id").single();
    if (error || !project) return ctx.auth.response(jsonError("Project could not be saved", 502));
    try { await saveProjectSnapshot(ctx.db, project.id, files); }
    catch { await ctx.db.from("projects").delete().eq("id", project.id); return ctx.auth.response(jsonError("Project files could not be saved", 502)); }
    const { data: conversation } = await ctx.db.from("conversations").insert({ owner_id: ctx.user.id, project_id: project.id, title: `Imported ${title}` }).select("id").single();
    if (conversation) await ctx.db.from("agent_sessions").insert({ conversation_id: conversation.id, project_id: project.id, runner_id: workspaceId, status: "completed" });
    await ctx.db.from("usage_events").insert({ user_id: ctx.user.id, project_id: project.id, event_name: "project_created", properties: { source: input.kind } });
    return ctx.auth.response(Response.json({ projectId: project.id, fileCount: Object.keys(files).length }, { status: 201 }));
  },
} } });
