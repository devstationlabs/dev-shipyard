import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowRight, Check, Plus, Users, X } from "lucide-react";
import { PageIntro } from "@/components/hackathon-app/summit";
import { card, pill } from "@/components/hackathon-app/summit-styles";
import { SignedIn } from "@/components/hackathon-app/Gate";
import { Person } from "@/components/hackathon-app/Person";
import { TeamAvatar } from "@/components/hackathon-app/Teams";
import { buttonCls, ghostCls } from "@/components/hackathons/bits";
import { teamAction, useMyTeams, useRefreshTeams } from "@/lib/hackathons/client";
import { cn } from "@/lib/utils";

// Your standing teams (lib/hackathons/teams.ts): the ones you own or are on,
// invitations to join others, and a way to create one.

export const Route = createFileRoute("/hackathons/teams/")({
  head: () => ({ meta: [{ title: "Your teams · DevStation Hackathons" }] }),
  component: TeamsPage,
});

function TeamsPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
      <PageIntro
        eyebrow="Your teams"
        title="Teams"
        actions={
          <Link to="/hackathons/teams/new" className={pill.primary}>
            <Plus className="h-4 w-4" /> Create a team
          </Link>
        }
      >
        The people you build with. Register for a hackathon as one of your teams, or start a project
        with them, and they're invited in one go.
      </PageIntro>
      <SignedIn next="/hackathons/teams">
        <MyTeams />
      </SignedIn>
    </div>
  );
}

function MyTeams() {
  const q = useMyTeams();
  const refresh = useRefreshTeams();
  const [busy, setBusy] = useState<string | null>(null);
  if (q.isLoading)
    return (
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className={cn(card, "h-44 animate-pulse")} />
        ))}
      </div>
    );
  if (q.isError) return <p className="text-sm text-danger">{(q.error as Error).message}</p>;
  const teams = q.data?.teams ?? [];
  const invites = q.data?.invites ?? [];

  const answer = async (id: string, action: "join" | "decline", name: string) => {
    setBusy(id);
    try {
      await teamAction({ action, id });
      toast.success(action === "join" ? `You joined ${name}` : "Invitation declined");
      refresh(id);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-8">
      {invites.length > 0 && (
        <section>
          <h2 className="text-sm font-medium text-foreground">Invitations</h2>
          <ul className="mt-3 space-y-2">
            {invites.map((t) => (
              <li
                key={t.id}
                className="flex flex-wrap items-center gap-3 rounded-2xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm"
              >
                <TeamAvatar
                  name={t.name}
                  color={t.color}
                  logo={t.logo}
                  className="h-9 w-9 text-xs"
                />
                <span className="min-w-0 flex-1 text-foreground">
                  <Person address={t.owner} className="font-medium" /> invited you to join{" "}
                  <Link
                    to="/hackathons/teams/$teamId"
                    params={{ teamId: t.id }}
                    className="font-medium hover:underline"
                  >
                    {t.name}
                  </Link>
                  {t.roles[t.invited[0]] && (
                    <>
                      {" "}
                      as <span className="font-medium">{t.roles[t.invited[0]]}</span>
                    </>
                  )}
                </span>
                <span className="flex gap-2">
                  <button
                    disabled={busy === t.id}
                    onClick={() => answer(t.id, "join", t.name)}
                    className={buttonCls}
                  >
                    <Check className="h-3.5 w-3.5" /> Accept
                  </button>
                  <button
                    disabled={busy === t.id}
                    onClick={() => answer(t.id, "decline", t.name)}
                    className={ghostCls}
                  >
                    <X className="h-3.5 w-3.5" /> Decline
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {teams.length === 0 ? (
        <div className={cn(card, "p-10 text-center")}>
          <Users className="mx-auto h-7 w-7 text-meta" />
          <h2 className="mt-3 text-lg font-medium text-foreground">No teams yet</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
            Create a team, invite the people you build with by email, and register for hackathons
            together.
          </p>
          <Link to="/hackathons/teams/new" className={cn(pill.primary, "mt-6")}>
            <Plus className="h-4 w-4" /> Create a team
          </Link>
        </div>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {teams.map((t) => (
            <li key={t.id}>
              <Link
                to="/hackathons/teams/$teamId"
                params={{ teamId: t.id }}
                className={cn(
                  card,
                  "group flex h-full flex-col p-5 transition hover:-translate-y-0.5",
                )}
              >
                <div className="flex items-start gap-3">
                  <TeamAvatar name={t.name} color={t.color} logo={t.logo} />
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-lg font-medium text-foreground group-hover:text-primary">
                      {t.name}
                    </h3>
                    <span
                      className={cn(
                        "mt-0.5 inline-block rounded-full px-2 py-0.5 text-xs font-medium",
                        t.role === "owner"
                          ? "bg-primary/10 text-primary"
                          : "bg-surface-2 text-meta",
                      )}
                    >
                      {t.role === "owner" ? "Owner" : "Member"}
                    </span>
                  </div>
                </div>
                {t.bio && (
                  <p className="mt-3 line-clamp-2 text-sm text-muted-foreground">{t.bio}</p>
                )}
                <div className="mt-auto flex items-center justify-between gap-2 pt-4 text-xs text-meta">
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-3.5 w-3.5" /> {1 + t.members.length}{" "}
                    {t.members.length === 0 ? "person" : "people"}
                    {t.invited.length + t.emailInvites.length > 0 &&
                      ` · ${t.invited.length + t.emailInvites.length} invited`}
                  </span>
                  <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
