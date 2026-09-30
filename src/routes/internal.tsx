import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

type Metrics = Record<string, number | Record<string, number>>;
const labels: Record<string, string> = {
  registeredUsers: "Registered users", newUsers7d: "New users · 7 days", dau: "Daily active users", wau: "Weekly active users", mau: "Monthly active users",
  returningUsers7d: "Returning users · 7 days", projects: "Projects", conversations: "Conversations", agentRuns: "Agent runs",
  agentSucceeded: "Successful runs", agentFailed: "Failed runs", deployments: "Confirmed deployments", qieDeployments: "QIE deployments",
  botDeployments: "BOT deployments", generatedApps: "Generated apps", cliUsers: "CLI users", templateUses: "Template uses",
  signupToPrompt: "Users with a first prompt", promptToProject: "Users who created a project", projectToBuild: "Users with a successful run",
};

export const Route = createFileRoute("/internal")({ head: () => ({ meta: [{ title: "Internal · DevStation" }] }), component: InternalPage });

function InternalPage() {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    void fetch("/api/admin-summary").then(async (response) => {
      if (!response.ok) throw new Error(response.status === 403 ? "This page is for DevStation administrators." : "Metrics could not be loaded.");
      setMetrics((await response.json() as { metrics: Metrics }).metrics);
    }).catch((cause) => setError(cause.message));
  }, []);
  return <main className="mx-auto max-w-6xl px-6 py-10">
    <p className="font-mono text-xs uppercase tracking-widest text-primary">Internal product intelligence</p>
    <h1 className="mt-3 text-3xl font-semibold">DevStation activity</h1>
    <p className="mt-2 text-sm text-muted-foreground">Live account and usage records. Historical wallet activity is excluded until ownership is verified.</p>
    {error && <p role="alert" className="mt-8 text-sm text-muted-foreground">{error}</p>}
    {!metrics && !error && <p className="mt-8 text-sm text-muted-foreground">Loading metrics…</p>}
    {metrics && <><div className="mt-8 grid gap-x-8 gap-y-5 border-t border-border pt-6 sm:grid-cols-2 lg:grid-cols-4">
      {Object.entries(labels).map(([key, label]) => <div key={key} className="border-b border-border pb-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-2 text-2xl font-semibold tabular-nums">{Number(metrics[key] ?? 0).toLocaleString()}</p></div>)}
    </div><section className="mt-10"><h2 className="text-lg font-medium">Acquisition</h2><div className="mt-3 divide-y divide-border">
      {Object.entries((metrics.acquisition ?? {}) as Record<string, number>).map(([source, count]) => <p key={source} className="flex justify-between py-2 text-sm"><span className="capitalize">{source}</span><span>{count}</span></p>)}
    </div></section></>}
  </main>;
}
