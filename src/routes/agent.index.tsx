import { createFileRoute } from "@tanstack/react-router";
import { CodingAgentPage } from "@/components/coding-agent/CodingAgentPage";

// "/" is the agent itself: no landing page in front, the way builder apps
// open straight into the product.
export const Route = createFileRoute("/agent/")({
  head: () => ({
    meta: [
      { title: "DevStation: build apps and contracts with an agent" },
      {
        name: "description",
        content:
          "Ask, research or build. DevStation's agent explains, builds apps, and writes, tests and deploys smart contracts, narrating every step.",
      },
    ],
  }),
  component: CodingAgentPage,
});
