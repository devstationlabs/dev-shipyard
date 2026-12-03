import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";
import { ArrowRight, FolderPlus, Heart, Plus, Trophy, Users } from "lucide-react";
import { PageIntro } from "@/components/hackathon-app/summit";
import { card, pill } from "@/components/hackathon-app/summit-styles";
import { SignedIn } from "@/components/hackathon-app/Gate";
import { PhaseChip } from "@/components/hackathons/bits";
import { useMyHackathons, useMyProjects } from "@/lib/hackathons/client";
import { relative, day } from "@/lib/hackathons/format";
import { useMe } from "@/lib/users/client";
import { cn } from "@/lib/utils";
import { Cover } from "@/components/hackathon-app/Cover";
import { ProjectLogo } from "@/components/hackathon-app/ProjectLogo";
import { StatusPill } from "@/components/hackathon-app/StatusPill";
import { LoadFailed } from "@/components/hackathon-app/LoadFailed";
import { Loading } from "@/components/shared/Loading";

// Your space on DevStation Hackathons: the projects you own or are on
// (drafts included), the hackathons you registered for or run, and
// invitations to join other people's projects.

const TABS = ["projects", "hackathons"] as const;

export const Route = createFileRoute("/hackathons/me")({
  head: () => ({ meta: [{ title: "Your projects and hackathons · DevStation Hackathons" }] }),
  validateSearch: z.object({ tab: z.enum(TABS).optional().catch(undefined) }),
  component: Mine,
});

function Mine() {
  const { tab = "projects" } = Route.useSearch();
  const me = useMe();
  const signedIn = !!me.data?.user;
  return (
    <div className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
      <PageIntro
        eyebrow="Your space"
        title={signedIn ? `Hi, ${me.data!.user!.name.split(" ")[0]}` : "Your projects"}
        actions={
          <>
            <Link to="/hackathons/p/new" className={pill.primary}>
              <Plus className="h-4 w-4" /> New project
            </Link>
            <Link to="/hackathons" className={pill.light}>
              Find a hackathon
            </Link>
          </>
        }
      >
        Your projects, drafts included, and the hackathons you take part in.
      </PageIntro>
      <SignedIn next="/hackathons/me">
        <div className="mb-6 inline-flex rounded-full bg-surface-2 p-1 ring-1 ring-inset ring-border">
          {TABS.map((t) => (
            <Link
              key={t}
              to="/hackathons/me"
              search={{ tab: t }}
              replace
              className={cn(
                "rounded-full px-5 py-1.5 text-sm font-medium capitalize transition",
                tab === t
                  ? "bg-surface text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t}
            </Link>
          ))}
        </div>
        {tab === "projects" ? <MyProjects /> : <MyHackathons />}
      </SignedIn>
    </div>
  );
}

function MyProjects() {
  const q = useMyProjects();
  if (q.isLoading) return <Loading label="Loading your projects" />;
  if (q.isError)
    return <LoadFailed what="your projects" error={q.error} onRetry={() => void q.refetch()} />;
  const projects = q.data?.projects ?? [];
  const invites = q.data?.invites ?? [];
  return (
    <div className="space-y-8">
      {invites.length > 0 && (
        <section>
          <h2 className="text-sm font-medium text-foreground">Invitations</h2>
          <ul className="mt-3 space-y-2">
            {invites.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-center gap-3 rounded-2xl border border-primary/30 bg-primary/5 px-5 py-3.5 text-sm"
              >
                <Users className="h-4 w-4 text-primary" />
                <span className="flex-1 text-foreground">
                  You're invited to join <span className="font-medium">{p.title}</span>
                </span>
                <Link
                  to="/hackathons/p/$projectId"
                  params={{ projectId: p.id }}
                  className={cn(pill.primary, "py-2")}
                >
                  Review <ArrowRight className="h-4 w-4" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {projects.length === 0 ? (
        <div className={cn(card, "p-10 text-center")}>
          <FolderPlus className="mx-auto h-7 w-7 text-meta" />
          <h2 className="mt-3 text-lg font-medium text-foreground">No projects yet</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
            Create a project page for what you're building. Publish it to the gallery and submit it
            to hackathons.
          </p>
          <Link to="/hackathons/p/new" className={cn(pill.primary, "mt-6")}>
            <Plus className="h-4 w-4" /> Create a project
          </Link>
        </div>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => (
            <li key={p.id}>
              <Link
                to="/hackathons/p/$projectId"
                params={{ projectId: p.id }}
                className={cn(
                  card,
                  "group block h-full overflow-hidden transition hover:-translate-y-0.5",
                )}
              >
                <Cover image={p.images[0]} title={p.title} />
                <div className="p-5">
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-xs font-medium",
                        p.published ? "bg-success/10 text-success" : "bg-warning/10 text-warning",
                      )}
                    >
                      {p.published ? "Published" : "Draft"}
                    </span>
                    {p.role === "member" && <span className="text-xs text-meta">Teammate</span>}
                  </div>
                  <div className="mt-3 flex min-w-0 items-center gap-3">
                    <ProjectLogo logo={p.logo} title={p.title} className="h-10 w-10 text-base" />
                    <h3 className="min-w-0 truncate text-lg font-medium text-foreground group-hover:text-primary">
                      {p.title}
                    </h3>
                  </div>
                  {p.tagline && (
                    <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{p.tagline}</p>
                  )}
                  <div className="mt-4 flex items-center gap-4 text-xs text-meta">
                    <span className="inline-flex items-center gap-1">
                      <Heart className="h-3.5 w-3.5" /> {p.likeCount}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Trophy className="h-3.5 w-3.5" /> {p.submissions.length}{" "}
                      {p.submissions.length === 1 ? "hackathon" : "hackathons"}
                    </span>
                    <span className="ml-auto">Edited {relative(p.updatedAt)}</span>
                  </div>
                  {p.submissions.some((x) => p.statuses?.[x.eventId]) && (
                    <ul className="mt-3 space-y-1.5 border-t border-border pt-3">
                      {p.submissions
                        .filter((x) => p.statuses?.[x.eventId])
                        .map((x) => (
                          <li
                            key={x.eventId}
                            className="flex items-center justify-between gap-2 text-xs"
                          >
                            <span className="truncate text-muted-foreground">{x.eventTitle}</span>
                            <StatusPill status={p.statuses[x.eventId]} />
                          </li>
                        ))}
                    </ul>
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MyHackathons() {
  const q = useMyHackathons();
  if (q.isLoading) return <Loading label="Loading your hackathons" />;
  if (q.isError)
    return <LoadFailed what="your hackathons" error={q.error} onRetry={() => void q.refetch()} />;
  const events = q.data?.events ?? [];
  if (events.length === 0)
    return (
      <div className={cn(card, "p-10 text-center")}>
        <Trophy className="mx-auto h-7 w-7 text-meta" />
        <h2 className="mt-3 text-lg font-medium text-foreground">No hackathons yet</h2>
        <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
          Register for a hackathon and it shows up here, with its deadline and your entry.
        </p>
        <Link to="/hackathons" className={cn(pill.primary, "mt-6")}>
          Find a hackathon <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    );
  return (
    <>
      <ul className={cn(card, "divide-y divide-border")}>
        {events.map((e) => (
          <li key={e.id}>
            <Link
              to="/hackathons/$id"
              params={{ id: e.id }}
              className="flex flex-wrap items-center gap-3 px-5 py-4 hover:bg-surface-2/40"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15.5px] font-medium text-foreground">
                  {e.title}
                </span>
                <span className="text-xs text-muted-foreground">
                  by {e.host}
                  {e.organiser ? " · you organise this" : ""}
                </span>
              </span>
              {e.myStatus && <StatusPill status={e.myStatus} />}
              <PhaseChip phase={e.phase} />
              <span className="w-32 text-right text-xs text-meta">
                {e.phase === "upcoming" ? "Opens " : "Deadline "}
                {e.phase === "ended" || e.phase === "judging"
                  ? day(e.deadline)
                  : relative(e.phase === "upcoming" ? e.startsAt : e.deadline)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {q.data?.more && (
        <p className="mt-3 text-xs text-meta">
          Showing your {events.length} most recent hackathons.
        </p>
      )}
    </>
  );
}
