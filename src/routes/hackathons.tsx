import { createFileRoute, Outlet } from "@tanstack/react-router";
import { AppFrame } from "@/components/hackathon-app/AppFrame";

// DevStation Hackathons (hackathon.devstation.online): every /hackathons page
// sits in the app's own frame, not the console's.
export const Route = createFileRoute("/hackathons")({
  component: () => (
    <AppFrame>
      <Outlet />
    </AppFrame>
  ),
});
