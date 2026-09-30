import type { User } from "@supabase/supabase-js";
import { requestAccount, trustedDatabase } from "./server";

export async function accountRequest(request: Request) {
  const auth = requestAccount(request);
  if (!auth) return { error: Response.json({ error: "Account service is not configured" }, { status: 503 }) } as const;
  const user = await auth.user();
  if (!user) return { error: auth.response(Response.json({ error: "Sign in to continue" }, { status: 401 })) } as const;
  const db = trustedDatabase();
  if (!db) return { error: auth.response(Response.json({ error: "Database service is not configured" }, { status: 503 })) } as const;
  return { auth, user, db } as const;
}

export async function projectRole(
  db: NonNullable<ReturnType<typeof trustedDatabase>>,
  user: User,
  projectId: string,
): Promise<"owner" | "editor" | "viewer" | null> {
  const { data: project } = await db.from("projects").select("owner_id").eq("id", projectId).maybeSingle();
  if (!project) return null;
  if (project.owner_id === user.id) return "owner";
  const { data: member } = await db.from("project_members").select("role").eq("project_id", projectId).eq("user_id", user.id).maybeSingle();
  return member?.role === "owner" || member?.role === "editor" || member?.role === "viewer" ? member.role : null;
}

export async function conversationRole(
  db: NonNullable<ReturnType<typeof trustedDatabase>>,
  user: User,
  conversationId: string,
) {
  const { data: conversation } = await db.from("conversations").select("id,owner_id,project_id,title").eq("id", conversationId).maybeSingle();
  if (!conversation) return null;
  if (conversation.owner_id === user.id) return { conversation, role: "owner" as const };
  if (!conversation.project_id) return null;
  const role = await projectRole(db, user, conversation.project_id);
  return role ? { conversation, role } : null;
}

export function jsonError(message: string, status: number) {
  return Response.json({ error: message }, { status });
}
