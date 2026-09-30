import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/launchkit/ai")({ beforeLoad: () => { throw redirect({ to: "/overview", replace: true }); } });
