import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { accountRequest, jsonError, projectRole } from "@/lib/account/data.server";
import { loadProjectSnapshot, safeProjectFiles } from "@/lib/account/project-snapshot.server";
import { COOKIE_NAME, openSession, readCookie } from "@/lib/github-oauth.server";
import { pushApp, repoNameFrom } from "@/lib/github";

const input = z.object({ projectId: z.string().uuid(), repoName: z.string().trim().min(1).max(90) });

/** A reviewed user action creates a new private GitHub repository from a project snapshot. */
export const Route = createFileRoute("/api/github-project")({ server: { handlers: {
  POST: async ({ request }) => {
    const ctx = await accountRequest(request);
    if ("error" in ctx) return ctx.error;
    const parsed = input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return ctx.auth.response(jsonError("Choose a repository name", 400));
    if (await projectRole(ctx.db, ctx.user, parsed.data.projectId) !== "owner")
      return ctx.auth.response(jsonError("Only the project owner can publish it", 403));
    const token = openSession(readCookie(request.headers.get("cookie"), COOKIE_NAME));
    if (!token) return ctx.auth.response(jsonError("Connect GitHub before publishing", 401));

    const { data: project } = await ctx.db.from("projects").select("title,github_repo").eq("id", parsed.data.projectId).single();
    if (!project) return ctx.auth.response(jsonError("Project unavailable", 404));
    if (project.github_repo) return ctx.auth.response(jsonError("This project already has a linked repository", 409));

    const files = safeProjectFiles(await loadProjectSnapshot(ctx.db, parsed.data.projectId) || {});
    const paths = Object.keys(files);
    if (!paths.length) return ctx.auth.response(jsonError("The project has no saved files yet", 400));
    if (paths.length > 300 || Buffer.byteLength(JSON.stringify(files)) > 8 * 1024 * 1024)
      return ctx.auth.response(jsonError("This project is too large for GitHub publishing", 413));

    try {
      const repo = await pushApp({
        token, repoName: repoNameFrom(parsed.data.repoName), isPrivate: true,
        files, message: `Add ${project.title} from DevStation`, onlyCreate: true,
      });
      await ctx.db.from("projects").update({ github_repo: `${repo.owner}/${repo.name}`, updated_at: new Date().toISOString() })
        .eq("id", parsed.data.projectId).is("github_repo", null);
      await ctx.db.from("usage_events").insert({ user_id: ctx.user.id, project_id: parsed.data.projectId, event_name: "github_published" });
      return ctx.auth.response(Response.json({ repo }, { headers: { "cache-control": "private, no-store" } }));
    } catch (error) {
      return ctx.auth.response(jsonError(error instanceof Error ? error.message : "GitHub could not publish the project", 502));
    }
  },
} } });
