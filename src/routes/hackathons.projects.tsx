import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Search } from "lucide-react";
import { useProjects } from "@/lib/hackathons/client";
import { ProjectCard } from "@/components/hackathon-app/ProjectCard";

export const Route = createFileRoute("/hackathons/projects")({
  head: () => ({ meta: [{ title: "Projects · DevStation Hackathons" }] }),
  component: Projects,
});

function Projects() {
  const projects = useProjects();
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const list = (projects.data ?? []).filter(
    (p) =>
      !needle ||
      [p.title, p.tagline, p.track, p.team, p.eventTitle].some((v) =>
        v.toLowerCase().includes(needle),
      ),
  );
  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <h1 className="text-2xl font-bold text-foreground">Projects</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        What builders shipped on QIE in DevStation hackathons. Projects appear here once judging
        starts.
      </p>
      <label className="relative mt-6 block max-w-md">
        <span className="sr-only">Search projects</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-meta" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by name, track or hackathon"
          className="w-full rounded-md border border-border bg-background py-2 pl-9 pr-3 text-sm text-foreground placeholder:text-meta focus:border-primary focus:outline-none"
        />
      </label>
      {projects.isLoading ? (
        <p className="mt-10 text-sm text-meta">Loading projects…</p>
      ) : list.length === 0 ? (
        <div className="mt-10 rounded-xl border border-dashed border-border p-10 text-center">
          <p className="text-sm text-foreground">
            {needle ? "No projects match that search." : "No projects to show yet."}
          </p>
          {!needle && (
            <p className="mt-1 text-xs text-meta">
              Submissions become public when a hackathon moves to judging.
            </p>
          )}
        </div>
      ) : (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((p) => (
            <ProjectCard key={`${p.eventId}:${p.id}`} p={p} />
          ))}
        </div>
      )}
    </div>
  );
}
