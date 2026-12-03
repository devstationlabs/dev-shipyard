import { createFileRoute, redirect } from "@tanstack/react-router";
import { CODING_AGENT_PATH } from "@/lib/site-hosts";

// The Coding Agent lives at /agent. This route stays so existing links,
// bookmarks and the in-app buttons that point here land on it rather than on
// a missing page.

export const Route = createFileRoute("/launchkit/coding-agent")({
  beforeLoad: () => {
    throw redirect({ to: CODING_AGENT_PATH, replace: true });
  },
});
