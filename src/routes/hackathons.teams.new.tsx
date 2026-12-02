import { createFileRoute } from "@tanstack/react-router";
import { PageIntro } from "@/components/hackathon-app/summit";
import { SignedIn } from "@/components/hackathon-app/Gate";
import { TeamForm } from "@/components/hackathon-app/Teams";

export const Route = createFileRoute("/hackathons/teams/new")({
  head: () => ({ meta: [{ title: "Create a team · DevStation Hackathons" }] }),
  component: NewTeam,
});

function NewTeam() {
  return (
    <div className="mx-auto max-w-2xl px-4 pb-20 sm:px-6">
      <PageIntro eyebrow="Create a team" title="Who do you build with?">
        Name your team, then invite people by email from its page. Register for hackathons as the
        team and everyone on it is invited at once.
      </PageIntro>
      <SignedIn next="/hackathons/teams/new">
        <TeamForm />
      </SignedIn>
    </div>
  );
}
