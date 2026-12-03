import { createFileRoute, Link } from "@tanstack/react-router";
import { Github, Globe, GraduationCap, MapPin } from "lucide-react";
import { usePublicProfile, useMe } from "@/lib/users/client";
import { useGallery, useProjects } from "@/lib/hackathons/client";
import { Cover } from "@/components/hackathon-app/Cover";
import { card } from "@/components/hackathon-app/summit-styles";
import { Heart } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/hackathon-app/AppFrame";
import { ProjectCard } from "@/components/hackathon-app/ProjectCard";
import { WalletText } from "@/components/builder/BuilderName";
import { Loading } from "@/components/shared/Loading";

export const Route = createFileRoute("/hackathons/u/$userId")({
  head: () => ({ meta: [{ title: "Builder · DevStation Hackathons" }] }),
  component: Profile,
});

function Profile() {
  const { userId } = Route.useParams();
  const profile = usePublicProfile(userId);
  const projects = useProjects(userId);
  const pages = useGallery(userId);
  const entries = (projects.data ?? []).filter((p) => !p.projectId);
  const me = useMe();
  if (profile.isLoading) return <Loading label="Loading profile" className="py-16" />;
  const p = profile.data;
  if (!p) {
    return <p className="px-6 py-16 text-center text-sm text-foreground">No such builder.</p>;
  }
  const mine = me.data?.user?.id === p.id;
  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
        <Avatar name={p.name} className="h-20 w-20 text-2xl" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold text-foreground">{p.name}</h1>
            {mine && (
              <Link
                to="/hackathons/account"
                search={{ edit: true }}
                className="rounded border border-border px-2.5 py-1 text-xs text-foreground hover:bg-surface-2"
              >
                Edit profile
              </Link>
            )}
          </div>
          {p.profile.headline && <p className="mt-1 text-muted-foreground">{p.profile.headline}</p>}
          <div className="mt-3 flex flex-wrap gap-4 text-xs text-meta">
            {p.profile.location && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5" /> {p.profile.location}
              </span>
            )}
            {p.profile.student && (
              <span className="inline-flex items-center gap-1">
                <GraduationCap className="h-3.5 w-3.5" /> Student
              </span>
            )}
            {p.profile.github && (
              <a
                href={`https://github.com/${p.profile.github}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-foreground"
              >
                <Github className="h-3.5 w-3.5" /> {p.profile.github}
              </a>
            )}
            {p.profile.website && (
              <a
                href={p.profile.website}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 hover:text-foreground"
              >
                <Globe className="h-3.5 w-3.5" /> Website
              </a>
            )}
            {p.wallet && (
              <span className="inline-flex items-center gap-1">
                Wallet <WalletText address={p.wallet} className="text-foreground" />
              </span>
            )}
          </div>
          {p.profile.bio && (
            <p className="mt-4 whitespace-pre-line text-sm text-foreground">{p.profile.bio}</p>
          )}
          {p.profile.skills.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-1.5">
              {p.profile.skills.map((s) => (
                <span
                  key={s}
                  className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs text-foreground"
                >
                  {s}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
      <h2 className="mt-10 text-lg font-medium text-foreground">Projects</h2>
      {(pages.data ?? []).length === 0 && entries.length === 0 ? (
        <p className="mt-2 text-sm text-meta">No public projects yet.</p>
      ) : (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {(pages.data ?? []).map((p) => (
            <Link
              key={p.id}
              to="/hackathons/p/$projectId"
              params={{ projectId: p.id }}
              className={cn(card, "group block overflow-hidden transition hover:-translate-y-0.5")}
            >
              <Cover image={p.image} title={p.title} />
              <div className="flex items-start justify-between gap-3 p-4">
                <div className="min-w-0">
                  <div className="truncate font-medium text-foreground group-hover:text-primary">
                    {p.title}
                  </div>
                  {p.tagline && (
                    <div className="mt-0.5 line-clamp-1 text-sm text-muted-foreground">
                      {p.tagline}
                    </div>
                  )}
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 text-xs text-meta">
                  <Heart className="h-3.5 w-3.5" /> {p.likeCount}
                </span>
              </div>
            </Link>
          ))}
          {entries.map((proj) => (
            <ProjectCard key={`${proj.eventId}:${proj.id}`} p={proj} />
          ))}
        </div>
      )}
    </div>
  );
}
