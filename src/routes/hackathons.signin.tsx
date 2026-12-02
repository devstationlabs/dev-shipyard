import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { AuthTabs } from "@/components/hackathon-app/AuthForms";

export const Route = createFileRoute("/hackathons/signin")({
  head: () => ({ meta: [{ title: "Sign in · DevStation Hackathons" }] }),
  validateSearch: z.object({ next: z.string().max(300).optional() }),
  component: SignIn,
});

function SignIn() {
  const { next } = Route.useSearch();
  return <AuthTabs mode="signin" next={next} />;
}
