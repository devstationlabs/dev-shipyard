import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { AuthCard, SignInForm } from "@/components/hackathon-app/AuthForms";

export const Route = createFileRoute("/hackathons/signin")({
  head: () => ({ meta: [{ title: "Sign in · DevStation Hackathons" }] }),
  validateSearch: z.object({ next: z.string().max(300).optional() }),
  component: SignIn,
});

function SignIn() {
  const { next } = Route.useSearch();
  return (
    <AuthCard
      title="Sign in"
      subtitle="Welcome back to DevStation Hackathons."
      footer={
        <>
          New here?{" "}
          <Link to="/hackathons/signup" search={{ next }} className="text-primary hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      <SignInForm next={next} />
    </AuthCard>
  );
}
