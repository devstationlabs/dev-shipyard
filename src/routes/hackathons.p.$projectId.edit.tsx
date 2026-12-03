import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { PageIntro } from "@/components/hackathon-app/summit";
import { ProjectEditor } from "@/components/hackathon-app/ProjectEditor";
import { SignedIn } from "@/components/hackathon-app/Gate";
import { isNotFound, useProject } from "@/lib/hackathons/client";
import { LoadFailed } from "@/components/hackathon-app/LoadFailed";
import { Loading } from "@/components/shared/Loading";

export const Route = createFileRoute("/hackathons/p/$projectId/edit")({
  head: () => ({ meta: [{ title: "Edit project · DevStation Hackathons" }] }),
  component: EditProject,
});

function EditProject() {
  const { projectId } = Route.useParams();
  const q = useProject(projectId);
  const p = q.data?.project;
  return (
    <div className="mx-auto max-w-3xl px-4 pb-20 sm:px-6">
      <PageIntro
        eyebrow="Edit project"
        title={p?.title ?? "Project"}
        actions={
          <Link
            to="/hackathons/p/$projectId"
            params={{ projectId }}
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" /> Back to the project
          </Link>
        }
      />
      <SignedIn next={`/hackathons/p/${projectId}/edit`}>
        {q.isLoading ? (
          <Loading label="Loading project" />
        ) : !p && q.isError && !isNotFound(q.error) ? (
          <LoadFailed what="this project" error={q.error} onRetry={() => void q.refetch()} />
        ) : !p ? (
          <p className="text-sm text-danger">No such project. It may have been deleted.</p>
        ) : p.role === "viewer" ? (
          <p className="text-sm text-danger">Only the project's team can edit it.</p>
        ) : (
          <ProjectEditor project={p} />
        )}
      </SignedIn>
    </div>
  );
}
