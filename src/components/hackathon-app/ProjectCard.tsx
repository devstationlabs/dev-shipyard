import { Link } from "@tanstack/react-router";
import { ExternalLink, Github, Lock, Trophy } from "lucide-react";
import type { ReactNode } from "react";
import type { PublicProject } from "@/lib/hackathons/client";
import { Cover } from "./Cover";
import { Person } from "./Person";
import { StatusPill } from "./StatusPill";

/** A project in the gallery: what it is, who built it, where to see it.
 *  `linkTitle` links the title to the project's page; `note` marks the card
 *  (e.g. still private); `showEvent` false leaves out the event chip;
 *  `showStatus` shows the build's status pill; `actions` go at the bottom
 *  (a host's review buttons). */
export function ProjectCard({
  p,
  linkTitle = false,
  note,
  showEvent = true,
  showStatus = false,
  actions,
}: {
  p: PublicProject;
  linkTitle?: boolean;
  note?: string;
  showEvent?: boolean;
  showStatus?: boolean;
  actions?: ReactNode;
}) {
  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-sm transition-colors hover:border-primary/50">
      {linkTitle && p.projectId ? (
        <Link to="/hackathons/p/$projectId" params={{ projectId: p.projectId }} tabIndex={-1}>
          <Cover image={p.image || undefined} title={p.title} />
        </Link>
      ) : (
        <Cover image={p.image || undefined} title={p.title} />
      )}
      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-semibold text-foreground">
            {linkTitle && p.projectId ? (
              <Link
                to="/hackathons/p/$projectId"
                params={{ projectId: p.projectId }}
                className="hover:text-primary"
              >
                {p.title}
              </Link>
            ) : (
              p.title
            )}
          </h3>
          {showStatus && p.status && <StatusPill status={p.status} />}
          {p.winner && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[10.5px] font-semibold text-warning">
              <Trophy className="h-3 w-3" /> {p.winner}
            </span>
          )}
        </div>
        {note && (
          <span className="mt-1.5 inline-flex w-fit items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
            <Lock className="h-3 w-3" /> {note}
          </span>
        )}
        {p.tagline && (
          <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{p.tagline}</p>
        )}
        {(showEvent || p.track) && (
          <div className="mt-3 flex flex-wrap gap-1.5 text-[10.5px]">
            {showEvent && (
              <Link
                to="/hackathons/$id"
                params={{ id: p.eventId }}
                className="rounded-full bg-surface-2 px-2 py-0.5 text-foreground hover:text-primary"
              >
                {p.eventTitle}
              </Link>
            )}
            {p.track && (
              <span className="rounded-full-full bg-primary/10 px-2 py-0.5 text-primary">
                {p.track}
              </span>
            )}
          </div>
        )}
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
        {actions && <div className="mt-3 border-t border-border pt-3">{actions}</div>}
      </div>
    </article>
  );
}
