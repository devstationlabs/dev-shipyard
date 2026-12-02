import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { Check, Crown, LogOut, Mail, Pencil, Trash2, UserMinus, UserPlus, X } from "lucide-react";
import { Eyebrow } from "@/components/hackathon-app/summit";
import { card, pill } from "@/components/hackathon-app/summit-styles";
import { Person } from "@/components/hackathon-app/Person";
import { TeamAvatar, TeamForm } from "@/components/hackathon-app/Teams";
import { Field, buttonCls, ghostCls, inputCls } from "@/components/hackathons/bits";
import { teamAction, useRefreshTeams, useTeam, type TeamView } from "@/lib/hackathons/client";
import { TEAM_SIZE_MAX } from "@/lib/hackathons/teams";
import { useMe } from "@/lib/users/client";
import { cn } from "@/lib/utils";

// A standing team's page: who is on it, invitations (the team's eyes only),
// inviting by email, leaving, and the owner's controls.

export const Route = createFileRoute("/hackathons/teams/$teamId")({
  head: () => ({ meta: [{ title: "Team · DevStation Hackathons" }] }),
  component: TeamPage,
});

const splitPeople = (raw: string) =>
  raw
    .split(/[\s,;]+/)
    .map((w) => w.trim())
    .filter(Boolean);

function TeamPage() {
  const { teamId } = Route.useParams();
  const q = useTeam(teamId);
  if (q.isLoading)
    return (
      <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
        <div className={cn(card, "h-64 animate-pulse")} />
      </div>
    );
  if (q.isError || !q.data)
    return (
      <div className="mx-auto max-w-xl px-4 py-20 text-center sm:px-6">
        <h1 className="text-3xl font-medium tracking-tight text-foreground">Team not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {(q.error as Error)?.message ?? "This team does not exist, or it was deleted."}
        </p>
        <Link to="/hackathons/teams" className={cn(pill.light, "mt-6")}>
          Your teams
        </Link>
      </div>
    );
  return <TeamBody team={q.data} />;
}

function TeamBody({ team: t }: { team: TeamView }) {
  const me = useMe();
  const navigate = useNavigate();
  const refresh = useRefreshTeams();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [emails, setEmails] = useState("");
  const owner = t.role === "owner";
  const inside = owner || t.role === "member";
  const room = TEAM_SIZE_MAX - t.members.length - t.invited.length;

  const act = async (body: Record<string, unknown>, done: string, after?: () => void) => {
    if (!me.data?.user) {
      void navigate({
        to: "/hackathons/signin",
        search: { next: `/hackathons/teams/${t.id}` },
      });
      return;
    }
    setBusy(true);
    try {
      await teamAction({ id: t.id, ...body });
      toast.success(done);
      refresh(t.id);
      after?.();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const label = (id: string) => (t.emails[id] ? ` (${t.emails[id]})` : "");

  return (
    <div className="mx-auto max-w-3xl px-4 pb-20 sm:px-6">
      <div className="pb-8 pt-10 sm:pt-14">
        <Link to="/hackathons/teams" className="text-xs text-muted-foreground hover:underline">
          ← Your teams
        </Link>
        <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-center">
          <TeamAvatar name={t.name} color={t.color} className="h-16 w-16 text-lg" />
          <div className="min-w-0 flex-1">
            <Eyebrow>Team</Eyebrow>
            <h1 className="mt-1 break-words text-3xl font-medium tracking-tight text-foreground sm:text-[40px] sm:leading-tight">
              {t.name}
            </h1>
            {t.bio && <p className="mt-1 text-[15px] text-muted-foreground">{t.bio}</p>}
          </div>
          {owner && !editing && (
            <button onClick={() => setEditing(true)} className={cn(pill.light, "shrink-0 py-2")}>
              <Pencil className="h-4 w-4" /> Edit team
            </button>
          )}
        </div>
      </div>

      {t.role === "invited" && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm">
          <Mail className="h-4 w-4 text-primary" />
          <span className="flex-1 text-foreground">
            <Person address={t.owner} className="font-medium" /> invited you to join this team.
          </span>
          <button
            disabled={busy}
            onClick={() => act({ action: "join" }, `You joined ${t.name}`)}
            className={buttonCls}
          >
            <Check className="h-3.5 w-3.5" /> Accept
          </button>
          <button
            disabled={busy}
            onClick={() =>
              act({ action: "decline" }, "Invitation declined", () =>
                navigate({ to: "/hackathons/teams" }),
              )
            }
            className={ghostCls}
          >
            <X className="h-3.5 w-3.5" /> Decline
          </button>
        </div>
      )}

      {editing && owner && (
        <div className="mb-6">
          <TeamForm team={t} onSaved={() => setEditing(false)} />
        </div>
      )}

      <section className={cn(card, "p-5 sm:p-6")}>
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-medium text-foreground">
            Members <span className="text-meta">· {1 + t.members.length}</span>
          </h2>
        </div>
        <ul className="mt-3 divide-y divide-border">
          {[t.owner, ...t.members].map((m) => (
            <li key={m} className="flex flex-wrap items-center gap-2 py-3 text-sm">
              <span className="min-w-0 flex-1">
                <Person address={m} className="font-medium text-foreground" />
                {inside && <span className="text-meta">{label(m)}</span>}
              </span>
              {m === t.owner ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
                  <Crown className="h-3 w-3" /> Owner
                </span>
              ) : (
                owner && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      if (confirm("Remove them from the team?"))
                        void act({ action: "remove-member", member: m }, "Removed from the team");
                    }}
                    className={cn(ghostCls, "px-3 py-1 text-xs")}
                  >
                    <UserMinus className="h-3.5 w-3.5" /> Remove
                  </button>
                )
              )}
            </li>
          ))}
        </ul>
        {inside && t.invited.length > 0 && (
          <>
            <h3 className="mt-5 text-sm font-medium text-foreground">Invited</h3>
            <ul className="mt-1 divide-y divide-border">
              {t.invited.map((m) => (
                <li key={m} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
                  <span className="min-w-0 flex-1">
                    <Person address={m} className="text-foreground" />
                    <span className="text-meta">{label(m)}</span>
                  </span>
                  <span className="text-xs text-meta">Not accepted yet</span>
                  {owner && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        act({ action: "remove-member", member: m }, "Invitation cancelled")
                      }
                      className={cn(ghostCls, "px-3 py-1 text-xs")}
                    >
                      <X className="h-3.5 w-3.5" /> Cancel
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {owner && (
        <section className={cn(card, "mt-6 space-y-3 p-5 sm:p-6")}>
          <h2 className="flex items-center gap-2 text-lg font-medium text-foreground">
            <UserPlus className="h-4 w-4 text-primary" /> Invite people
          </h2>
          <Field
            label="Emails"
            hint={`One per line. Each needs a DevStation Hackathons account and accepts the invitation while signed in. Room for ${Math.max(0, room)} more.`}
          >
            <textarea
              className={cn(inputCls, "min-h-[80px]")}
              value={emails}
              onChange={(v) => setEmails(v.target.value)}
              placeholder="teammate@example.com"
            />
          </Field>
          <button
            disabled={busy || !splitPeople(emails).length || room <= 0}
            onClick={() =>
              act({ action: "invite", people: splitPeople(emails) }, "Invitations sent", () =>
                setEmails(""),
              )
            }
            className={buttonCls}
          >
            <Mail className="h-3.5 w-3.5" /> Send invitations
          </button>
        </section>
      )}

      {inside && (
        <section className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-5 py-4 text-sm">
          <span className="text-muted-foreground">
            {owner
              ? "Deleting the team does not change event entries or projects it was used for."
              : "Leaving the team does not take you off events or projects you joined with it."}
          </span>
          {owner ? (
            <button
              disabled={busy}
              onClick={() => {
                if (confirm(`Delete ${t.name}? Its members lose it from their teams.`))
                  void act({ action: "delete" }, "Team deleted", () =>
                    navigate({ to: "/hackathons/teams" }),
                  );
              }}
              className={cn(ghostCls, "text-danger")}
            >
              <Trash2 className="h-3.5 w-3.5" /> Delete team
            </button>
          ) : (
            <button
              disabled={busy}
              onClick={() =>
                act({ action: "leave" }, `You left ${t.name}`, () =>
                  navigate({ to: "/hackathons/teams" }),
                )
              }
              className={ghostCls}
            >
              <LogOut className="h-3.5 w-3.5" /> Leave team
            </button>
          )}
        </section>
      )}
    </div>
  );
}
