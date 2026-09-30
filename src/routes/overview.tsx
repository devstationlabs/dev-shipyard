import { createFileRoute } from "@tanstack/react-router";
import { AgentWorkspace } from "@/components/agent/AgentWorkspace";

export const Route = createFileRoute("/overview")({
  head: () => ({ meta: [
    { title: "Home · DevStation Agent" },
    { name: "description", content: "Describe what you want to build or do. DevStation chooses the right tools." },
  ] }),
  component: AgentWorkspace,
});
