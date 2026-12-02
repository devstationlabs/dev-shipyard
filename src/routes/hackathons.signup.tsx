import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { AuthTabs } from "@/components/hackathon-app/AuthForms";

export const Route = createFileRoute("/hackathons/signup")({
  head: () => ({ meta: [{ title: "Create your account · DevStation Hackathons" }] }),
  validateSearch: z.object({ next: z.string().max(300).optional() }),
  component: SignUp,
});

function SignUp() {
  const { next } = Route.useSearch();
  return <AuthTabs mode="signup" next={next} />;
}
