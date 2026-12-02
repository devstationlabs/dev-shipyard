import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { Heart, Plus, Search, Trophy } from "lucide-react";
import { useGalleryPages, useProjects, type ProjectSummary } from "@/lib/hackathons/client";
import { ProjectCard } from "@/components/hackathon-app/ProjectCard";
import { PageIntro } from "@/components/hackathon-app/summit";
import { card, pill } from "@/components/hackathon-app/summit-styles";
import { Cover } from "@/components/hackathon-app/Cover";
import { Person } from "@/components/hackathon-app/Person";
import { cn } from "@/lib/utils";

// The gallery: every published project page, a page at a time (searched and
// sorted on the server), plus hackathon entries made without one (public once
// their hackathon is judging). Search, sort by likes or recency, or show only
// winners.

const SORTS = ["popular", "newest", "winners"] as const;

export const Route = createFileRoute("/hackathons/projects")({
  head: () => ({ meta: [{ title: "Project gallery · DevStation Hackathons" }] }),
  validateSearch: z.object({ sort: z.enum(SORTS).optional().catch(undefined) }),
  component: Gallery,
});

function Gallery() {
  const { sort = "popular" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const entries = useProjects();
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  // Searched on the server: wait for a pause in typing.
  const [search, setSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setSearch(needle), 250);
    return () => clearTimeout(t);
  }, [needle]);
  const pages = useGalleryPages(sort, search);

  // Prizes won by project pages, from the hackathons they were entered in.
  const won = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of entries.data ?? []) if (e.projectId && e.winner) m.set(e.projectId, e.winner);
    return m;
  }, [entries.data]);

  // Pages can overlap when the gallery changes between them.
  const projectPages = [
    ...new Map(
      (pages.data?.pages ?? []).flatMap((pg) => pg.projects).map((p) => [p.id, p]),
    ).values(),
  ];
  const loose = (entries.data ?? [])
    .filter((e) => !e.projectId)
    .filter(
      (p) =>
        !needle ||
        [p.title, p.tagline, p.track, p.team, p.eventTitle].some((v) =>
          v.toLowerCase().includes(needle),
        ),
    )
    .filter((p) => sort !== "winners" || p.winner);
  const loading = pages.isLoading || entries.isLoading;
  // A failed load is not an empty gallery.
  const failed = !loading && (pages.isError || entries.isError);
  const empty = !loading && !failed && projectPages.length === 0 && loose.length === 0;

  return (
    <div className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
      <PageIntro
        eyebrow="Gallery"
        title="What builders shipped on QIE."
        actions={
          <Link to="/hackathons/p/new" className={pill.primary}>
            <Plus className="h-4 w-4" /> Add your project
          </Link>
        }
      >
        Project pages builders published, and hackathon entries once judging starts.
      </PageIntro>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <label className="relative w-full sm:w-80">
          <span className="sr-only">Search projects</span>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-meta" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by name, tech or hackathon"
            className="w-full rounded-full border border-border bg-surface py-2 pl-10 pr-4 text-sm text-foreground shadow-sm placeholder:text-meta focus:border-primary focus:outline-none"
          />
        </label>
        <div className="inline-flex rounded-full bg-surface-2 p-1 ring-1 ring-inset ring-border">
          {SORTS.map((s) => (
            <button
              key={s}
              onClick={() => void navigate({ search: { sort: s }, replace: true })}
              aria-pressed={sort === s}
              className={cn(
                "rounded-full px-4 py-1.5 text-sm font-medium capitalize transition",
                sort === s
                  ? "bg-surface text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className={cn(card, "h-72 animate-pulse")} />
          ))}
        </div>
      ) : failed && projectPages.length === 0 && loose.length === 0 ? (
        <div className={cn(card, "mt-8 p-10 text-center")} role="alert">
          <p className="text-[15px] font-medium text-foreground">Could not load the gallery.</p>
          <p className="mt-1 text-sm text-muted-foreground">Check your connection and try again.</p>
          <button
            onClick={() => {
              void pages.refetch();
              void entries.refetch();
            }}
            className={cn(pill.dark, "mt-5")}
          >
            Try again
          </button>
        </div>
      ) : empty ? (
        <div className={cn(card, "mt-8 p-10 text-center")}>
          <p className="text-[15px] font-medium text-foreground">
            {needle
              ? "No projects match that search."
              : sort === "winners"
                ? "No winners announced yet."
                : "No projects yet."}
          </p>
          {!needle && sort !== "winners" && (
            <>
              <p className="mt-1 text-sm text-muted-foreground">Be the first to publish one.</p>
              <Link to="/hackathons/p/new" className={cn(pill.dark, "mt-5")}>
                <Plus className="h-4 w-4" /> Create a project
              </Link>
            </>
          )}
        </div>
      ) : (
        <>
          {projectPages.length > 0 && (
            <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {projectPages.map((p) => (
                <GalleryCard key={p.id} p={p} prize={won.get(p.id)} />
              ))}
            </ul>
          )}
          {pages.hasNextPage && (
            <div className="mt-6 text-center">
              <button
                onClick={() => void pages.fetchNextPage()}
                disabled={pages.isFetchingNextPage}
                className={cn(pill.light, "disabled:opacity-60")}
              >
                {pages.isFetchingNextPage ? "Loading…" : "Load more"}
              </button>
            </div>
          )}
          {failed && (
            <p className="mt-6 text-center text-sm text-danger" role="alert">
              Some projects could not be loaded.{" "}
              <button
                onClick={() => {
                  void pages.refetch();
                  void entries.refetch();
                }}
                className="font-medium underline"
              >
                Try again
              </button>
            </p>
          )}
          {loose.length > 0 && (
            <>
              <h2 className="mt-12 text-sm font-medium text-muted-foreground">Hackathon entries</h2>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {loose.map((p) => (
                  <ProjectCard key={`${p.eventId}:${p.id}`} p={p} />
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function GalleryCard({ p, prize }: { p: ProjectSummary; prize?: string }) {
  return (
    <li>
      <Link
        to="/hackathons/p/$projectId"
        params={{ projectId: p.id }}
        className={cn(
          card,
          "group flex h-full flex-col overflow-hidden transition hover:-translate-y-0.5",
        )}
      >
        <div className="relative">
          <Cover image={p.image} title={p.title} />
          {prize && (
            <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-white/95 px-2.5 py-1 text-xs font-medium text-[#0b0b0e] shadow">
              <Trophy className="h-3.5 w-3.5 text-primary" /> {prize}
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col p-5">
          <h3 className="text-lg font-medium tracking-tight text-foreground group-hover:text-primary">
            {p.title}
          </h3>
          {p.tagline && (
            <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{p.tagline}</p>
          )}
          {p.builtWith.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1">
              {p.builtWith.slice(0, 4).map((t) => (
                <span
                  key={t}
                  className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-foreground"
                >
                  {t}
                </span>
              ))}
            </div>
          )}
          <div className="mt-auto flex items-center justify-between gap-3 pt-4 text-xs text-muted-foreground">
            <span className="min-w-0 truncate">
              <Person address={p.owner} className="text-foreground" plain />
              {p.members.length > 0 && ` +${p.members.length}`}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1">
              <Heart className="h-3.5 w-3.5" /> {p.likeCount}
            </span>
          </div>
        </div>
      </Link>
    </li>
  );
}
