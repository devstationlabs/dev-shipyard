import { Link } from "@tanstack/react-router";
import { ExternalLink, Github, Trophy } from "lucide-react";
import type { PublicProject } from "@/lib/hackathons/client";
import { Person } from "./Person";

/** A project in the gallery: what it is, who built it, where to see it. */
export function ProjectCard({ p }: { p: PublicProject }) {
  return (
    <article className="flex flex-col rounded-2xl border border-border bg-surface shadow-sm p-4 transition-colors hover:border-primary/50">
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-semibold text-foreground">{p.title}</h3>
        {p.winner && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[10.5px] font-semibold text-warning">
            <Trophy className="h-3 w-3" /> {p.winner}
          </span>
        )}
      </div>
      {p.tagline && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{p.tagline}</p>}
      <div className="mt-3 flex flex-wrap gap-1.5 text-[10.5px]">
        <Link
          to="/hackathons/$id"
          params={{ id: p.eventId }}
          className="rounded-full bg-surface-2 px-2 py-0.5 text-foreground hover:text-primary"
        >
          {p.eventTitle}
        </Link>
        {p.track && (
          <span className="rounded-full-full bg-primary/10 px-2 py-0.5 text-primary">
            {p.track}
          </span>
        )}
      </div>
      <div className="mt-3 text-xs text-meta">
        {p.team ? <span className="text-foreground">{p.team}</span> : null}
        {p.team && p.people.length ? " · " : null}
        {p.people.map((id, i) => (
          <span key={id}>
            {i > 0 && ", "}
            <Person address={id} className="text-foreground" />
          </span>
        ))}
      </div>
      <div className="mt-auto flex gap-3 pt-4 text-xs">
        {p.appUrl && (
          <a
            href={p.appUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-primary hover:underline"
          >
            <ExternalLink className="h-3.5 w-3.5" /> Live app
          </a>
        )}
        {p.repoUrl && (
          <a
            href={p.repoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-primary hover:underline"
          >
            <Github className="h-3.5 w-3.5" /> Code
          </a>
        )}
      </div>
    </article>
  );
}
