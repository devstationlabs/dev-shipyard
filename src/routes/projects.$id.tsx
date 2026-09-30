import { createFileRoute } from "@tanstack/react-router";
import { AgentWorkspace } from "@/components/agent/AgentWorkspace";

export const Route = createFileRoute("/projects/$id")({ component: ProjectWorkspace });

function ProjectWorkspace() {
  const { id } = Route.useParams();
  return <AgentWorkspace projectId={id} />;
}
