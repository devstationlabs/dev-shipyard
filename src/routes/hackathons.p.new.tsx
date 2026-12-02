import { createFileRoute } from "@tanstack/react-router";
import { PageIntro } from "@/components/hackathon-app/summit";
import { ProjectEditor } from "@/components/hackathon-app/ProjectEditor";
import { SignedIn } from "@/components/hackathon-app/Gate";

export const Route = createFileRoute("/hackathons/p/new")({
  head: () => ({ meta: [{ title: "New project · DevStation Hackathons" }] }),
  component: NewProject,
});

function NewProject() {
  return (
    <div className="mx-auto max-w-3xl px-4 pb-20 sm:px-6">
      <PageIntro eyebrow="New project" title="What did you build?">
        Your project gets its own page. It stays a draft, seen only by you and your teammates, until
        you publish it. Submit it to any open hackathon from its page.
      </PageIntro>
      <SignedIn next="/hackathons/p/new">
        <ProjectEditor />
      </SignedIn>
    </div>
  );
}
