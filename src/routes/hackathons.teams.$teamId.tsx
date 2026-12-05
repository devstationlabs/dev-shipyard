import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  Check,
  Crown,
  LogOut,
  Mail,
  Pencil,
  Plus,
  Trash2,
  UserMinus,
  UserPlus,
  X,
} from "lucide-react";
import { Eyebrow } from "@/components/hackathon-app/summit";
import { card, pill } from "@/components/hackathon-app/summit-styles";
import { Person } from "@/components/hackathon-app/Person";
import { RoleChip, RolePicker, TeamAvatar, TeamForm } from "@/components/hackathon-app/Teams";
import { buttonCls, ghostCls, inputCls } from "@/components/hackathons/bits";
import { teamAction, useRefreshTeams, useTeam, type TeamView } from "@/lib/hackathons/client";
import { OWNER_ROLE, TEAM_ROLES, TEAM_SIZE_MAX, teamRoleSchema } from "@/lib/hackathons/teams";
import { useMe } from "@/lib/users/client";
import { cn } from "@/lib/utils";
import { useDraft } from "@/hooks/useDraft";
import { Loading } from "@/components/shared/Loading";

// A standing team's page: who is on it and their roles, invitations (the
// team's eyes only), inviting by email with a role each, leaving, and the
// owner's controls.

export const Route = createFileRoute("/hackathons/teams/$teamId")({
  head: () => ({ meta: [{ title: "Team · DevStation Hackathons" }] }),
  component: TeamPage,
});

function TeamPage() {
  const { teamId } = Route.useParams();
  const q = useTeam(teamId);
  if (q.isLoading)
    return (
      <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
        <Loading label="Loading team" />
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

type Act = (body: Record<string, unknown>, done: string, after?: () => void) => Promise<void>;

function TeamBody({ team: t }: { team: TeamView }) {
  const me = useMe();
  const navigate = useNavigate();
  const refresh = useRefreshTeams();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const owner = t.role === "owner";
  const inside = owner || t.role === "member";
  const room = TEAM_SIZE_MAX - t.members.length - t.invited.length - t.emailInvites.length;

  const act: Act = async (body, done, after) => {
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
  const myRole = t.role === "invited" ? t.roles[t.invited[0]] : "";

  return (
    <div className="mx-auto max-w-3xl px-4 pb-20 sm:px-6">
      <div className="pb-8 pt-10 sm:pt-14">
        <Link to="/hackathons/teams" className="text-xs text-muted-foreground hover:underline">
          ← Your teams
        </Link>
        <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-center">
          <TeamAvatar name={t.name} color={t.color} logo={t.logo} className="h-20 w-20 text-xl" />
          <div className="min-w-0 flex-1">
            <Eyebrow>Team</Eyebrow>
            <h1 className="mt-1 break-words text-3xl font-medium tracking-tight text-foreground sm:text-[40.5px] sm:leading-tight">
              {t.name}
            </h1>
            {t.bio && <p className="mt-1 text-[15.5px] text-muted-foreground">{t.bio}</p>}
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
            <Person address={t.owner} className="font-medium" /> invited you to join this team
            {myRole ? (
              <>
                {" "}
                as <span className="font-medium">{myRole}</span>
              </>
            ) : null}
            .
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
            <PersonRow
              key={m}
              id={m}
              team={t}
              busy={busy}
              act={act}
              detail={inside ? label(m) : ""}
              badge={
                m === t.owner ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
                    <Crown className="h-3 w-3" /> Owner
                  </span>
                ) : null
              }
              action={
                m !== t.owner && owner ? (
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
                ) : null
              }
            />
          ))}
        </ul>
        {inside && t.invited.length + t.emailInvites.length > 0 && (
          <>
            <h3 className="mt-5 text-sm font-medium text-foreground">Invited</h3>
            <ul className="mt-1 divide-y divide-border">
              {t.invited.map((m) => (
                <PersonRow
                  key={m}
                  id={m}
                  team={t}
                  busy={busy}
                  act={act}
                  pending
                  detail={label(m)}
                  badge={<span className="text-xs text-meta">Not accepted yet</span>}
                  action={
                    owner ? (
                      <button
                        disabled={busy}
                        onClick={() =>
                          act({ action: "remove-member", member: m }, "Invitation cancelled")
                        }
                        className={cn(ghostCls, "px-3 py-1 text-xs")}
                      >
                        <X className="h-3.5 w-3.5" /> Cancel
                      </button>
                    ) : null
                  }
                />
              ))}
              {/* Invitations by email (the owner's eyes only), by the address
                  the owner typed until they are accepted. */}
              {t.emailInvites.map((x) => (
                <PersonRow
                  key={x.key}
                  id={x.key}
                  email={x.email}
                  team={t}
                  busy={busy}
                  act={act}
                  pending
                  detail=""
                  badge={<span className="text-xs text-meta">Not accepted yet</span>}
                  action={
                    <button
                      disabled={busy}
                      onClick={() =>
                        act({ action: "remove-member", member: x.key }, "Invitation cancelled")
                      }
                      className={cn(ghostCls, "px-3 py-1 text-xs")}
                    >
                      <X className="h-3.5 w-3.5" /> Cancel
                    </button>
                  }
                />
              ))}
            </ul>
          </>
        )}
      </section>

      {owner && <InviteSection teamId={t.id} busy={busy} room={room} act={act} />}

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

/** Someone on the team or invited to it: who, their role (the owner changes
 *  it here), and the owner's controls. */
function PersonRow({
  id,
  team: t,
  busy,
  act,
  detail,
  badge,
  action,
  pending,
  email,
}: {
  id: string;
  /** For an invitation by email: the address, shown instead of a person. */
  email?: string;
  team: TeamView;
  busy: boolean;
  act: Act;
  detail: string;
  badge: ReactNode;
  action: ReactNode;
  pending?: boolean;
}) {
  const role = t.roles[id] ?? "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(role);
  const canEdit = t.role === "owner";
  const save = () => {
    const parsed = teamRoleSchema.safeParse(draft);
    if (!parsed.success) return toast.error(parsed.error.issues[0].message);
    void act({ action: "set-role", member: id, role: parsed.data }, "Role saved", () =>
      setEditing(false),
    );
  };
  return (
    <li className={cn("flex flex-wrap items-center gap-2 text-sm", pending ? "py-2.5" : "py-3")}>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0">
          {email ? (
            <span className="inline-flex items-center gap-1.5 text-foreground">
              <Mail className="h-3.5 w-3.5 text-meta" aria-hidden />
              {email}
            </span>
          ) : (
            <Person address={id} className={cn("text-foreground", !pending && "font-medium")} />
          )}
          {detail && <span className="text-meta">{detail}</span>}
        </span>
        {!editing && <RoleChip role={role} />}
        {canEdit && !editing && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setDraft(role);
              setEditing(true);
            }}
            aria-label="Change role"
            title="Change role"
            className="rounded-full p-1 text-meta transition hover:bg-surface-2 hover:text-foreground"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        )}
      </span>
      {badge}
      {action}
      {editing && (
        <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center">
          <RolePicker
            value={draft}
            onChange={setDraft}
            options={id === t.owner ? [OWNER_ROLE, ...TEAM_ROLES] : TEAM_ROLES}
            autoFocus
          />
          <span className="flex shrink-0 gap-2">
            <button type="button" disabled={busy} onClick={save} className={buttonCls}>
              <Check className="h-3.5 w-3.5" /> Save role
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setEditing(false)}
              className={ghostCls}
            >
              Cancel
            </button>
          </span>
        </div>
      )}
    </li>
  );
}

interface InviteRow {
  key: number;
  email: string;
  role: string;
}
let rowKey = 0;
const blankRow = (): InviteRow => ({ key: ++rowKey, email: "", role: "" });

/** The owner invites people: an email and a role per row. */
function InviteSection({
  teamId,
  busy,
  room,
  act,
}: {
  teamId: string;
  busy: boolean;
  room: number;
  act: Act;
}) {
  const [initialRows] = useState<InviteRow[]>(() => [blankRow()]);
  // Kept as a draft so leaving or reloading the page does not lose the rows;
  // rows with nothing typed are not worth keeping.
  const [rows, setRows, clearDraft] = useDraft(`hackathon-team-invite:${teamId}`, initialRows, {
    toStored: (rs) => (rs.some((r) => r.email.trim() || r.role) ? rs : initialRows),
  });
  // Rows restored from a draft carry their own keys: new rows must not reuse them.
  useEffect(() => {
    rowKey = Math.max(rowKey, ...rows.map((r) => r.key));
  }, [rows]);
  const [error, setError] = useState<string | null>(null);
  const filled = rows.filter((r) => r.email.trim());
  const setRow = (key: number, patch: Partial<InviteRow>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const send = () => {
    setError(null);
    const invites: { email: string; role: string }[] = [];
    for (const r of filled) {
      const role = teamRoleSchema.safeParse(r.role);
      if (!role.success) return setError(`${r.email.trim()}: ${role.error.issues[0].message}`);
      invites.push({ email: r.email.trim(), role: role.data });
    }
    if (invites.length > room)
      return setError(`There is room for ${Math.max(0, room)} more on this team.`);
    void act({ action: "invite", invites }, "Invitations sent", () => {
      clearDraft();
      setRows([blankRow()]);
    });
  };

  return (
    <section className={cn(card, "mt-6 space-y-4 p-5 sm:p-6")}>
      <div>
        <h2 className="flex items-center gap-2 text-lg font-medium text-foreground">
          <UserPlus className="h-4 w-4 text-primary" /> Invite people
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          An email and a role for each person. Each accepts the invitation while signed in to
          DevStation Hackathons; someone without an account yet sees it once they sign up with that
          email. Room for {Math.max(0, room)} more.
        </p>
      </div>
      <ul className="space-y-3">
        {rows.map((r, i) => {
          const removeRow = (cls: string) =>
            rows.length > 1 && (
              <button
                type="button"
                onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                aria-label={`Remove row ${i + 1}`}
                className={cn(
                  "rounded-full p-1.5 text-meta transition hover:bg-surface-2 hover:text-foreground",
                  cls,
                )}
              >
                <X className="h-4 w-4" />
              </button>
            );
          return (
            <li
              key={r.key}
              className={cn(
                "flex flex-col gap-2 sm:flex-row sm:items-start",
                rows.length > 1 && "rounded-2xl border border-border p-3 sm:border-0 sm:p-0",
              )}
            >
              {rows.length > 1 && (
                <div className="flex items-center justify-between sm:hidden">
                  <span className="text-xs font-medium text-meta">Person {i + 1}</span>
                  {removeRow("-my-1")}
                </div>
              )}
              <input
                className={cn(inputCls, "sm:w-[44%] sm:shrink-0")}
                type="email"
                value={r.email}
                onChange={(e) => setRow(r.key, { email: e.target.value })}
                placeholder="teammate@example.com"
                aria-label={`Email ${i + 1}`}
                maxLength={200}
              />
              <RolePicker
                value={r.role}
                onChange={(role) => setRow(r.key, { role })}
                label={`Role ${i + 1}`}
              />
              {removeRow("hidden sm:mt-1.5 sm:inline-flex")}
            </li>
          );
        })}
      </ul>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={rows.length >= Math.max(1, room)}
          onClick={() => setRows((rs) => [...rs, blankRow()])}
          className={ghostCls}
        >
          <Plus className="h-3.5 w-3.5" /> Add another
        </button>
        <button
          type="button"
          disabled={busy || !filled.length || room <= 0}
          onClick={send}
          className={buttonCls}
        >
          <Mail className="h-3.5 w-3.5" /> Send invitations
        </button>
      </div>
    </section>
  );
}
