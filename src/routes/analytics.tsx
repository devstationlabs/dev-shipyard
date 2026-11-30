import { createFileRoute, redirect } from "@tanstack/react-router";

// The Analytics page was removed: the overview and the explorer carry the
// numbers it showed. The address stays as a redirect because it has been
// linked to, and a dead bookmark is a worse answer than a moved page.

export const Route = createFileRoute("/analytics")({
  beforeLoad: () => {
    throw redirect({ to: "/overview", replace: true });
  },
});
