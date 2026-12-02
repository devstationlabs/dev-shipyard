import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { AuthCard, ResetForm } from "@/components/hackathon-app/AuthForms";

export const Route = createFileRoute("/hackathons/forgot")({
  head: () => ({ meta: [{ title: "Reset your password · DevStation Hackathons" }] }),
  validateSearch: z.object({ email: z.string().max(254).optional() }),
  component: Forgot,
});

function Forgot() {
  const { email } = Route.useSearch();
  return (
    <AuthCard
      title="Reset your password"
      subtitle="We will email you a code to set a new one."
      footer={
        <Link to="/hackathons/signin" className="text-primary hover:underline">
          Back to sign in
        </Link>
      }
    >
      <ResetForm initialEmail={email} />
    </AuthCard>
  );
}
