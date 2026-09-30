import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowRight, Plus } from "lucide-react";

type Project = { id: string; title: string; description: string | null; kind: string; updated_at: string };

export const Route = createFileRoute("/projects/")({ component: ProjectsPage });

function ProjectsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    void fetch("/api/projects").then(async (response) => {
      if (!response.ok) throw new Error(response.status === 401 ? "Sign in to see your projects." : "Projects could not be loaded.");
      setProjects((await response.json() as { projects: Project[] }).projects);
    }).catch((cause) => setError(cause.message)).finally(() => setLoading(false));
  }, []);
  return <main className="mx-auto max-w-5xl px-5 py-10 sm:px-8">
    <div className="flex items-end justify-between border-b border-border pb-6">
      <div><p className="font-mono text-xs uppercase tracking-widest text-primary">Your workspace</p><h1 className="mt-2 text-3xl font-semibold">Projects</h1></div>
      <Link to="/overview" className="flex items-center gap-2 bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground"><Plus className="h-4 w-4" />Start with the agent</Link>
    </div>
    {loading && <p className="py-10 text-sm text-muted-foreground">Loading projects…</p>}
    {error && <p role="alert" className="py-10 text-sm text-muted-foreground">{error} <Link to="/login" className="text-primary underline">Sign in</Link></p>}
    {!loading && !error && projects.length === 0 && <p className="py-14 text-sm text-muted-foreground">Your projects will appear here after you start building with DevStation Agent.</p>}
    <div className="divide-y divide-border">{projects.map((project) => <Link key={project.id} to="/projects/$id" params={{ id: project.id }} className="flex items-center justify-between gap-6 py-5 hover:text-primary">
      <div><h2 className="font-medium">{project.title}</h2><p className="mt-1 text-sm text-muted-foreground">{project.description || project.kind}</p></div><ArrowRight className="h-4 w-4 shrink-0" />
    </Link>)}</div>
  </main>;
}
