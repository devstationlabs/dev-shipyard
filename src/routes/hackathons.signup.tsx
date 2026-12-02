import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { AuthCard, SignUpForm } from "@/components/hackathon-app/AuthForms";

export const Route = createFileRoute("/hackathons/signup")({
  head: () => ({ meta: [{ title: "Create your account · DevStation Hackathons" }] }),
  validateSearch: z.object({ next: z.string().max(300).optional() }),
  component: SignUp,
});

function SignUp() {
  const { next } = Route.useSearch();
  return (
    <AuthCard
      title="Create your account"
      subtitle="Join hackathons, form a team, submit projects and get paid on QIE."
      footer={
        <>
          Already have an account?{" "}
          <Link to="/hackathons/signin" search={{ next }} className="text-primary hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      <SignUpForm next={next} />
    </AuthCard>
  );
}
