import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { accountRequest, conversationRole, jsonError, projectRole } from "@/lib/account/data.server";
import { planIntent, type TaskPlan } from "@/lib/agent/intent";
import { providerFromEnv } from "@/lib/agent/providers";
import type { ProviderMessage } from "@/lib/agent/providers/types";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { loadProjectSnapshot, saveProjectSnapshot } from "@/lib/account/project-snapshot.server";
import { runner, type RunnerView } from "@/lib/agent/runner.server";
import { describeDeploymentDetails, readDeploymentDetails, type RecordedDeployment } from "@/lib/account/deployment-details.server";

const startSchema = z.object({
  prompt: z.string().trim().min(1).max(20_000),
  conversationId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
});

function sessionView(row: Record<string, unknown>, runnerView?: RunnerView) {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    projectId: row.project_id,
    status: row.status,
    plan: row.plan,
    reply: runnerView?.reply ?? "",
    progress: runnerView?.status ?? "",
    error: runnerView?.error ?? row.error_summary,
    events: (runnerView?.events ?? []).map((event) => ({ kind: event.kind, message: event.message, tool: event.tool })),
    preview: (row.plan as TaskPlan | null)?.needsPreview ? runnerView?.preview ?? null : null,
  };
}

export const Route = createFileRoute("/api/agent-turn")({
  server: { handlers: {
    GET: async ({ request }) => {
      const ctx = await accountRequest(request);
      if ("error" in ctx) return ctx.error;
      const id = new URL(request.url).searchParams.get("id");
      if (!id || !z.string().uuid().safeParse(id).success) return ctx.auth.response(jsonError("Invalid agent session", 400));
      const { data: session } = await ctx.db.from("agent_sessions").select("*").eq("id", id).maybeSingle();
      if (!session || !await conversationRole(ctx.db, ctx.user, session.conversation_id)) return ctx.auth.response(jsonError("Session unavailable", 404));
      const { data: sessionProject } = session.project_id ? await ctx.db.from("projects").select("owner_id").eq("id", session.project_id).maybeSingle() : { data: null };
      const runnerOwner = sessionProject?.owner_id || ctx.user.id;
      const previewPending = (session.plan as TaskPlan | null)?.needsPreview && session.status === "completed";
      if (!session.runner_id || (session.status !== "running" && !previewPending)) return ctx.auth.response(Response.json({ session: sessionView(session) }));
      const current = await runner(`/agent/workspaces/${encodeURIComponent(session.runner_id)}`, runnerOwner);
      if (!current.ok || !current.workspace) return ctx.auth.response(jsonError("Agent workspace is unavailable", 502));
      const view = current.workspace;
      if (session.status === "running" && view.phase !== "running") {
        const status = view.phase === "idle" ? "completed" : view.phase === "cancelled" ? "cancelled" : "failed";
        let snapshotError: string | null = null;
        if (status === "completed" && session.project_id) {
          try {
            const snapshot = await runner(`/agent/workspaces/${encodeURIComponent(session.runner_id)}/files`, runnerOwner);
            if (!snapshot.ok || !snapshot.files) throw new Error("Project files are unavailable");
            await saveProjectSnapshot(ctx.db, session.project_id, snapshot.files);
          } catch (error) {
            snapshotError = error instanceof Error ? error.message : "Project files could not be saved";
          }
        }
        // Compare-and-set ensures concurrent polls append the reply once.
        const { data: changed } = await ctx.db.from("agent_sessions").update({ status, error_summary: snapshotError || view.error, updated_at: new Date().toISOString() })
          .eq("id", id).eq("status", "running").select("id");
        if (changed?.length && view.reply.trim()) {
          await ctx.db.from("messages").insert({ conversation_id: session.conversation_id, role: "assistant", content: view.reply });
        }
        if (changed?.length) {
          const executions = view.events.filter((event) => event.tool && ["step.completed", "step.failed", "handoff"].includes(event.kind))
            .map((event) => ({ agent_session_id: id, tool: event.tool!,
              status: event.kind === "step.failed" ? "failed" : event.kind === "handoff" ? "waiting_approval" : "completed",
              summary: event.message.slice(0, 1000), details: { eventKind: event.kind },
              ...(event.at ? { started_at: event.at, completed_at: event.at } : {}),
            }));
          if (executions.length) await ctx.db.from("tool_executions").insert(executions);
        }
        if (changed?.length) await ctx.db.from("usage_events").insert({
          user_id: ctx.user.id, project_id: session.project_id, event_name: status === "completed" ? "agent_completed" : "agent_failed",
          properties: { intent: session.intent, error: view.error ?? snapshotError },
        });
        if (changed?.length && status === "completed" && session.project_id &&
            (session.plan as TaskPlan | null)?.kind === "APPLICATION_BUILD") {
          await ctx.db.from("generated_apps").upsert({ project_id: session.project_id, status: "draft" }, { onConflict: "project_id" });
        }
        session.status = status;
        session.error_summary = snapshotError || view.error;
      }
      return ctx.auth.response(Response.json({ session: sessionView(session, view) }));
    },
    POST: async ({ request }) => {
      const ctx = await accountRequest(request);
      if ("error" in ctx) return ctx.error;
      if (!checkRateLimit(`agent-turn:${ctx.user.id}:${clientKeyFromRequest(request)}`, 40, 60 * 60 * 1000)) {
        return ctx.auth.response(jsonError("Too many requests. Try again later.", 429));
      }
      const input = startSchema.safeParse(await request.json().catch(() => null));
      if (!input.success) return ctx.auth.response(jsonError("Describe what you want DevStation to do", 400));
      const provider = providerFromEnv();
      if (!provider) return ctx.auth.response(jsonError("The agent is not configured", 503));
      let projectId = input.data.projectId ?? null;
      if (projectId && !await projectRole(ctx.db, ctx.user, projectId)) return ctx.auth.response(jsonError("Project unavailable", 403));
      let conversationId = input.data.conversationId ?? null;
      if (conversationId) {
        const access = await conversationRole(ctx.db, ctx.user, conversationId);
        if (!access) return ctx.auth.response(jsonError("Conversation unavailable", 403));
        if (access.role === "viewer") return ctx.auth.response(jsonError("This conversation is read-only", 403));
        if (projectId && access.conversation.project_id && access.conversation.project_id !== projectId) return ctx.auth.response(jsonError("Conversation belongs to another project", 400));
        if (projectId && !access.conversation.project_id) {
          if (await projectRole(ctx.db, ctx.user, projectId) === "viewer") return ctx.auth.response(jsonError("This project is read-only", 403));
          if (access.conversation.owner_id !== ctx.user.id) return ctx.auth.response(jsonError("Only the conversation owner can attach it to a project", 403));
          const { error } = await ctx.db.from("conversations").update({ project_id: projectId, updated_at: new Date().toISOString() })
            .eq("id", conversationId).is("project_id", null);
          if (error) return ctx.auth.response(jsonError("Could not attach this conversation to the project", 502));
        }
        projectId = access.conversation.project_id ?? projectId;
      }
      if (projectId && await projectRole(ctx.db, ctx.user, projectId) === "viewer") {
        return ctx.auth.response(jsonError("This project is read-only", 403));
      }
      const { data: quotaReserved, error: quotaError } = await ctx.auth.client.rpc("consume_agent_turn");
      if (quotaError) return ctx.auth.response(jsonError("Usage limit could not be checked", 503));
      if (!quotaReserved) return ctx.auth.response(jsonError("Your hourly agent allowance is used. Try again later.", 429));
      if (!conversationId) {
        const { data: created, error } = await ctx.db.from("conversations").insert({ owner_id: ctx.user.id, project_id: projectId, title: input.data.prompt.slice(0, 80) }).select("id").single();
        if (error || !created) return ctx.auth.response(jsonError("Could not start a conversation", 502));
        conversationId = created.id;
      }
      const { data: historyRows } = await ctx.db.from("messages").select("role,content").eq("conversation_id", conversationId)
        .order("created_at", { ascending: false }).limit(12);
      const history: ProviderMessage[] = (historyRows ?? []).reverse().filter((row) => row.role === "user" || row.role === "assistant")
        .map((row) => ({ role: row.role as "user" | "assistant", content: row.content }));
      const { data: project } = projectId ? await ctx.db.from("projects").select("owner_id,title,description,kind,network").eq("id", projectId).maybeSingle() : { data: null };
      const projectFiles = projectId ? await loadProjectSnapshot(ctx.db, projectId).catch(() => null) : null;
      const manifest = projectFiles ? Object.entries(projectFiles).slice(0, 80).map(([path, content]) => {
        const declarations = path.endsWith(".sol") ? [...content.matchAll(/\b(?:contract|interface|library)\s+([A-Za-z_][A-Za-z0-9_]*)/g)].map((match) => match[1]).slice(0, 5) : [];
        return declarations.length ? `${path} (${declarations.join(", ")})` : path;
      }).join(", ") : "";
      let deploymentQuery = ctx.auth.client.from("deployments")
        .select("id,chain_id,tx_hash,contract_address,metadata").order("created_at", { ascending: false }).limit(1);
      deploymentQuery = projectId ? deploymentQuery.eq("project_id", projectId) : deploymentQuery.eq("user_id", ctx.user.id);
      const { data: recentDeploymentRows } = await deploymentQuery;
      const recentDeployment = recentDeploymentRows?.[0] ?? null;
      const context = [
        project ? `${project.title} (${project.kind}); ${project.description}; network ${project.network ?? "unspecified"}. Existing files: ${manifest || "none yet"}` : "",
        recentDeployment ? `Recent recorded deployment: network ${recentDeployment.chain_id}, transaction ${recentDeployment.tx_hash}, contract ${recentDeployment.contract_address}.` : "",
      ].filter(Boolean).join(" ") || undefined;
      const { error: writeError } = await ctx.db.from("messages").insert({ conversation_id: conversationId, role: "user", content: input.data.prompt });
      if (writeError) return ctx.auth.response(jsonError("Could not save your message", 502));
      await ctx.db.from("acquisition_attribution").upsert({ user_id: ctx.user.id, source: "direct" }, { onConflict: "user_id", ignoreDuplicates: true });

      let plan: TaskPlan;
      try {
        plan = await planIntent(provider, { prompt: input.data.prompt, projectContext: context, history });
      } catch (error) {
        return ctx.auth.response(jsonError(error instanceof Error ? error.message : "Planning failed", 502));
      }
      if (projectId) plan.project = "existing";
      if (plan.project === "existing" && !projectId && !(plan.resultSurface === "logs" && recentDeployment)) {
        plan.questions = ["Which project should I use? Open it from Projects, then send this request again."];
      }
      if (plan.questions.length) {
        const reply = plan.questions.join("\n\n");
        await ctx.db.from("messages").insert({ conversation_id: conversationId, role: "assistant", content: reply });
        const { data: session } = await ctx.db.from("agent_sessions").insert({ conversation_id: conversationId, project_id: projectId, status: "waiting", intent: plan.kind, plan }).select("*").single();
        return ctx.auth.response(Response.json({ session: sessionView(session ?? {}, undefined), reply }));
      }

      if (plan.resultSurface === "logs" && !plan.needsWallet && !plan.needsDeployment &&
          ["ONCHAIN_INTERACTION", "VERIFICATION", "QUESTION", "EXPLANATION"].includes(plan.kind)) {
        const requestedHash = input.data.prompt.match(/\b0x[a-fA-F0-9]{64}\b/)?.[0]?.toLowerCase();
        let deployment = recentDeployment;
        if (requestedHash) {
          const { data } = await ctx.auth.client.from("deployments")
            .select("id,chain_id,tx_hash,contract_address,metadata").eq("tx_hash", requestedHash).limit(1).maybeSingle();
          deployment = data;
        }
        let reply: string;
        if (!deployment) reply = "I could not find that transaction in your recorded deployments. Open Deployments to choose a transaction, or link the wallet that deployed it.";
        else {
          try { reply = describeDeploymentDetails(await readDeploymentDetails(deployment as RecordedDeployment)); }
          catch { reply = "I found the deployment, but the network could not provide its transaction details right now. Try again shortly or open its explorer link from Deployments."; }
        }
        await ctx.db.from("messages").insert({ conversation_id: conversationId, role: "assistant", content: reply });
        const { data: session } = await ctx.db.from("agent_sessions").insert({ conversation_id: conversationId, project_id: projectId, status: "completed", intent: plan.kind, plan }).select("*").single();
        await ctx.db.from("usage_events").insert({ user_id: ctx.user.id, project_id: projectId, event_name: "deployment_inspected" });
        return ctx.auth.response(Response.json({ session: sessionView(session ?? {}, undefined), reply }));
      }

      const conversational = new Set(["QUESTION", "EXPLANATION"]);
      if (conversational.has(plan.kind)) {
        const sourceEntries = Object.entries(projectFiles ?? {}).filter(([path]) => /\.(sol|ts|tsx|js|jsx|json|md)$/.test(path))
          .sort(([a], [b]) => Number(input.data.prompt.toLowerCase().includes(b.toLowerCase())) - Number(input.data.prompt.toLowerCase().includes(a.toLowerCase())))
          .slice(0, 5);
        const sourceContext = sourceEntries.map(([path, content]) => `File ${path}:\n${content.slice(0, 12_000)}`).join("\n\n").slice(0, 45_000);
        const missingSource = plan.kind === "EXPLANATION" && !sourceContext && !/\b(?:contract|pragma solidity|function)\b/i.test(input.data.prompt);
        const reply = missingSource ? "Open the project that contains the contract, or paste the contract here, and I’ll explain it in plain language." :
          (await provider.generate({ system: "You are DevStation Agent. Answer accurately and plainly using the conversation and supplied project files. Explain technical details when asked. If source code is missing, say what is missing. Do not claim to have changed files or deployed anything.", messages: [...history, { role: "user", content: `${context ? `Project: ${context}\n` : ""}${sourceContext ? `Relevant files:\n${sourceContext}\n` : ""}${input.data.prompt}` }], maxTokens: 2400 })).text.trim();
        await ctx.db.from("messages").insert({ conversation_id: conversationId, role: "assistant", content: reply });
        const { data: session } = await ctx.db.from("agent_sessions").insert({ conversation_id: conversationId, project_id: projectId, status: "completed", intent: plan.kind, plan }).select("*").single();
        await ctx.db.from("usage_events").insert({ user_id: ctx.user.id, project_id: projectId, event_name: "agent_answered", properties: { intent: plan.kind } });
        return ctx.auth.response(Response.json({ session: sessionView(session ?? {}, undefined), reply }));
      }

      if (plan.kind === "RESEARCH") {
        const created = await runner("/agent/workspaces", ctx.user.id, { method: "POST", body: JSON.stringify({ source: { kind: "blank" } }) });
        if (!created.ok || !created.workspace) return ctx.auth.response(jsonError("Research could not start", 502));
        const { data: session, error } = await ctx.db.from("agent_sessions").insert({ conversation_id: conversationId, status: "running", intent: plan.kind, plan, runner_id: created.workspace.id }).select("*").single();
        if (error || !session) return ctx.auth.response(jsonError("Research session could not be saved", 502));
        const sent = await runner(`/agent/workspaces/${encodeURIComponent(created.workspace.id)}/messages`, ctx.user.id, { method: "POST",
          body: JSON.stringify({ prompt: input.data.prompt, context: `Research the question with web_search and fetch_url. Cite direct source links. Do not create project files or a preview. ${context ? `Project: ${context}` : ""}`, preview: false }) });
        if (!sent.ok) return ctx.auth.response(jsonError("Research could not start", 502));
        return ctx.auth.response(Response.json({ session: sessionView(session, sent.workspace) }, { status: 202 }));
      }

      if (!projectId) {
        const { data: created, error } = await ctx.db.from("projects").insert({ owner_id: ctx.user.id, title: plan.goal.slice(0, 160), kind: plan.needsFrontend ? "application" : plan.kind === "SMART_CONTRACT" || plan.kind === "DEPLOYMENT" ? "contract" : "general", network: plan.network }).select("id").single();
        if (error || !created) return ctx.auth.response(jsonError("Could not create the project", 502));
        projectId = created.id;
        await ctx.db.from("conversations").update({ project_id: projectId }).eq("id", conversationId);
        await ctx.db.from("usage_events").insert({ user_id: ctx.user.id, project_id: projectId, event_name: "project_created", properties: { kind: plan.kind, network: plan.network } });
      }
      const runnerOwner = project?.owner_id || ctx.user.id;
      const { data: previous } = await ctx.db.from("agent_sessions").select("runner_id").eq("project_id", projectId)
        .not("runner_id", "is", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
      let runnerId = previous?.runner_id as string | undefined;
      if (runnerId) {
        const existing = await runner(`/agent/workspaces/${encodeURIComponent(runnerId)}`, runnerOwner);
        if (!existing.ok) runnerId = undefined;
        else if (existing.workspace?.phase === "running") return ctx.auth.response(jsonError("This project is already being worked on. Wait for that task to finish.", 409));
      }
      if (!runnerId) {
        if (!projectId) return ctx.auth.response(jsonError("A project is required for this task", 400));
        const files = projectFiles ?? await loadProjectSnapshot(ctx.db, projectId);
        if (previous?.runner_id && !files) return ctx.auth.response(jsonError("Saved project files are unavailable. Please retry after the workspace is restored.", 503));
        const source = files ? { kind: "files", files } : { kind: "blank" };
        const created = await runner("/agent/workspaces", runnerOwner, { method: "POST", body: JSON.stringify({ source }) });
        if (!created.ok || !created.workspace) return ctx.auth.response(jsonError("The agent workspace could not start", 502));
        runnerId = created.workspace.id;
      }
      const { data: session, error: sessionError } = await ctx.db.from("agent_sessions").insert({ conversation_id: conversationId, project_id: projectId, status: "running", intent: plan.kind, plan, runner_id: runnerId }).select("*").single();
      if (sessionError || !session) return ctx.auth.response(jsonError("Could not save the agent run", 502));
      const sent = await runner(`/agent/workspaces/${encodeURIComponent(runnerId)}/messages`, runnerOwner, {
        method: "POST", body: JSON.stringify({ prompt: input.data.prompt,
          context: `Task plan: ${JSON.stringify(plan)}\nRecent conversation: ${history.slice(-6).map((message) => `${message.role}: ${message.content.slice(0, 240)}`).join(" | ")}`.slice(0, 2000),
          preview: plan.needsPreview }),
      });
      if (!sent.ok) {
        await ctx.db.from("agent_sessions").update({ status: "failed", error_summary: "The agent could not start this task" }).eq("id", session.id);
        return ctx.auth.response(jsonError("The agent could not start this task", sent.status));
      }
      await ctx.db.from("usage_events").insert({ user_id: ctx.user.id, project_id: projectId, event_name: "agent_started", properties: { intent: plan.kind } });
      return ctx.auth.response(Response.json({ session: sessionView(session, sent.workspace) }, { status: 202 }));
    },
  } },
});
