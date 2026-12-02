import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { AuthCard, VerifyForm } from "@/components/hackathon-app/AuthForms";

export const Route = createFileRoute("/hackathons/verify")({
  head: () => ({ meta: [{ title: "Confirm your email · DevStation Hackathons" }] }),
  validateSearch: z.object({
    email: z.string().max(254).default(""),
    next: z.string().max(300).optional(),
  }),
  component: Verify,
});

function Verify() {
  const { email, next } = Route.useSearch();
  if (!email) {
    return (
      <AuthCard title="Confirm your email">
        <p className="text-sm text-muted-foreground">
          <Link to="/hackathons/signin" className="text-primary hover:underline">
            Sign in
          </Link>{" "}
          and we will send you a new code.
        </p>
      </AuthCard>
    );
  }
  return (
    <AuthCard
      title="Check your email"
      subtitle={
        <>
          We sent a 6-digit code to <span className="font-medium text-foreground">{email}</span>. It
          expires in 10 minutes.
        </>
      }
    >
      <VerifyForm email={email} next={next} />
    </AuthCard>
  );
}
