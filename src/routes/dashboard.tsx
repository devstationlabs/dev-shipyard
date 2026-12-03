import { createFileRoute, redirect } from "@tanstack/react-router";

// /dashboard: the builder dashboard lives at /activity ("Dashboard" in the
// sidebar).
export const Route = createFileRoute("/dashboard")({
  beforeLoad: () => {
    throw redirect({ to: "/activity", replace: true, statusCode: 301 });
  },
});
