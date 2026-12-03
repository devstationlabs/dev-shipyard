import { createFileRoute, redirect } from "@tanstack/react-router";

// /launchkit on its own: LaunchKit's first page is the marketplace.
export const Route = createFileRoute("/launchkit/")({
  beforeLoad: () => {
    throw redirect({ to: "/launchkit/marketplace", replace: true, statusCode: 301 });
  },
});
