import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useMe } from "@/lib/users/client";
import { featuredById } from "@/lib/hackathons/featured";
import { FeaturedEvent } from "@/components/hackathon-app/FeaturedEvent";
import { toast } from "sonner";
import { Check, CheckCircle2, Gavel, LogOut, Pencil, Send, UserPlus, Users, X } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { SignInHint } from "@/components/hackathons/SignIn";
import { Person } from "@/components/hackathon-app/Person";
import {
  Field,
  OutLink,
  PhaseChip,
  Prose,
  Section,
  buttonCls,
  ghostCls,
  inputCls,
} from "@/components/hackathons/bits";
import { money, relative, utc, when } from "@/lib/hackathons/format";
import { hackathonAction, useHackathon, useRefreshHackathon } from "@/lib/hackathons/client";
import { MAX_TEAM, type EventView, type SubmissionView } from "@/lib/hackathons/model";
import { slugForChainId } from "@/lib/explorer/network";
import { chainConfig } from "@/lib/chains";
import { truncateAddress, truncateHash } from "@/lib/wallet";

export const Route = createFileRoute("/hackathons/$id/")({
  head: ({ params }) => ({
    meta: [
      {
        title: `${featuredById(params.id)?.title ?? "Hackathon"} · DevStation Hackathons`,
      },
    ],
  }),
  component: EventPage,
});

function EventPage() {
  const { id } = Route.useParams();
  const featured = featuredById(id);
  if (featured) return <FeaturedEvent h={featured} />;
  return <HostedEvent id={id} />;
}

function HostedEvent({ id }: { id: string }) {
  const q = useHackathon(id);
  if (q.isLoading) return <p className="p-8 font-mono text-xs text-meta">Loading…</p>;
  if (q.isError || !q.data)
    return (
      <div className="p-8 font-mono text-xs">
        <p className="text-danger">{(q.error as Error)?.message ?? "Not found."}</p>
        <Link to="/hackathons" className="mt-2 inline-block text-primary hover:underline">
          All hackathons
        </Link>
      </div>
    );
  return <EventBody event={q.data.event} viewer={q.data.viewer} />;
}

function EventBody({ event: e, viewer }: { event: EventView; viewer: string | null }) {
  const me = useMe();
  const navigate = useNavigate();
  const refresh = useRefreshHackathon();
  const [busy, setBusy] = useState(false);
  const canJoin = (e.phase === "upcoming" || e.phase === "open") && !e.registered;
  const judge = e.role === "judge" || e.role === "organiser";

  const act = async (body: Record<string, unknown>, done: string) => {
    if (!me.data?.user) {
      navigate({ to: "/hackathons/signin", search: { next: `/hackathons/${e.id}` } });
      return;
    }
    setBusy(true);
    try {
      await hackathonAction({ id: e.id, ...body });
      toast.success(done);
      refresh(e.id);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const join = () => act({ action: "register" }, `You're registered for ${e.title}`);
  const regOpen = e.phase === "upcoming" || e.phase === "open";

  const winnerOf = (s: SubmissionView) => e.winners.filter((w) => w.submissionId === s.id);

  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "Hackathons", e.title]}
        title={e.title}
        subtitle={e.tagline || `${e.kind === "bounty" ? "Bounty" : "Hackathon"} by ${e.host}`}
      />
      <div className="space-y-8 px-5 py-4 sm:px-8 sm:py-6 lg:px-12">
        <SignInHint viewer={viewer} eventId={e.id} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 font-mono text-xs">
          <PhaseChip phase={e.phase} />
          <span className="text-muted-foreground">
            by{" "}
            {e.hostUrl ? (
              <OutLink href={e.hostUrl}>{e.host}</OutLink>
            ) : (
              <span className="text-foreground">{e.host}</span>
            )}
          </span>
          <span className="text-muted-foreground" title={utc(e.startsAt)}>
            Opens <span className="text-foreground">{when(e.startsAt)}</span>
          </span>
          <span className="text-muted-foreground" title={utc(e.deadline)}>
            Deadline <span className="text-foreground">{when(e.deadline)}</span> (
            {relative(e.deadline)})
          </span>
          {e.resultsBy && (
            <span className="text-muted-foreground">
              Results by <span className="text-foreground">{when(e.resultsBy)}</span>
            </span>
          )}
          <span className="text-muted-foreground">
            {e.participantCount} joined · {e.entryCount} {e.entryCount === 1 ? "entry" : "entries"}
          </span>
          <span className="text-muted-foreground">
            {e.chains.map((c) => (c === 1990 ? "QIE Mainnet" : "QIE Testnet")).join(" or ")}
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {canJoin && (
            <button
              onClick={join}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-60"
            >
              <UserPlus className="h-4 w-4" />
              {e.kind === "bounty" ? "Take on this bounty" : "Register for this hackathon"}
            </button>
          )}
          {!regOpen && !e.registered && e.kind !== "bounty" && (
            <span className="inline-flex items-center rounded-md border border-border px-4 py-2 text-sm text-meta">
              Registration closed
            </span>
          )}
          {e.registered && e.phase !== "ended" && (
            <span className="inline-flex items-center gap-1.5 rounded-md bg-success/10 px-3 py-2 text-sm font-medium text-success">
              <CheckCircle2 className="h-4 w-4" /> You're registered
            </span>
          )}
          {e.phase === "open" && !e.memberOf && (
            <Link to="/hackathons/$id/submit" params={{ id: e.id }} className={buttonCls}>
              <Send className="h-3.5 w-3.5" />{" "}
              {e.mine
                ? "Edit your entry"
                : e.kind === "bounty"
                  ? "Submit a claim"
                  : "Submit a project"}
            </Link>
          )}
          {judge && (
            <Link to="/hackathons/$id/judge" params={{ id: e.id }} className={ghostCls}>
              <Gavel className="h-3.5 w-3.5" />{" "}
              {e.role === "organiser" ? "Judge and award" : "Judge"}
            </Link>
          )}
          {e.role === "organiser" && !e.winnersPublishedAt && (
            <Link to="/hackathons/new" search={{ edit: e.id }} className={ghostCls}>
              <Pencil className="h-3.5 w-3.5" /> Edit event
            </Link>
          )}
        </div>

        {e.invites.length > 0 && regOpen && (
          <Section title="Team invitations">
            <ul className="divide-y divide-border rounded border border-border">
              {e.invites.map((inv) => (
                <li
                  key={inv.from}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 font-mono text-xs"
                >
                  <span className="text-muted-foreground">
                    <Person address={inv.from} className="text-foreground" /> invited you to
                    {inv.team ? ` ${inv.team}` : " their team"}
                    {inv.title ? ` (${inv.title})` : ""}
                  </span>
                  <span className="flex gap-2">
                    <button
                      disabled={busy || !!e.mine}
                      title={e.mine ? "Withdraw your own entry first" : undefined}
                      onClick={() =>
                        act({ action: "join-team", captain: inv.from }, "You joined the team")
                      }
                      className={buttonCls}
                    >
                      <Check className="h-3.5 w-3.5" /> Accept
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        act({ action: "leave-team", captain: inv.from }, "Invitation declined")
                      }
                      className={ghostCls}
                    >
                      <X className="h-3.5 w-3.5" /> Decline
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {e.memberOf && (
          <div className="flex flex-wrap items-center gap-2 rounded border border-border bg-surface px-3 py-2 font-mono text-xs text-muted-foreground">
            <Users className="h-3.5 w-3.5 text-primary" />
            <span className="flex-1">
              You are on <Person address={e.memberOf} className="text-foreground" />
              &apos;s team. They submit and receive prizes for the team.
            </span>
            {regOpen && (
              <button
                disabled={busy}
                onClick={() => act({ action: "leave-team" }, "You left the team")}
                className={ghostCls}
              >
                <LogOut className="h-3.5 w-3.5" /> Leave team
              </button>
            )}
          </div>
        )}

        {e.myTeam && !e.memberOf && regOpen && (
          <TeamPanel
            event={e}
            busy={busy}
            onSave={(team, invite) =>
              act({ action: "register", registration: { team, invite } }, "Team saved")
            }
          />
        )}

        {e.winners.length > 0 && (
          <Section
            title={e.winnersPublishedAt ? "Winners" : "Winners (draft, only organisers see this)"}
          >
            <ul className="divide-y divide-border rounded border border-border">
              {e.winners.map((w) => {
                const s = e.submissions.find((x) => x.id === w.submissionId);
                return (
                  <li
                    key={w.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 font-mono text-xs"
                  >
                    <span>
                      <span className="text-primary">{w.prize}</span> ·{" "}
                      <span className="text-foreground">{s?.title ?? "entry"}</span>{" "}
                      {s && (
                        <Person address={s.wallet ?? s.entrant} className="text-muted-foreground" />
                      )}
                    </span>
                    <span className="text-muted-foreground">
                      {money(w.amount, w.currency)}
                      {w.payout ? (
                        <>
                          {" · paid "}
                          <OutLink
                            href={`${chainConfig(w.payout.chainId).explorerUrl.replace(/\/$/, "")}/tx/${w.payout.txHash}`}
                          >
                            {truncateHash(w.payout.txHash)}
                          </OutLink>
                        </>
                      ) : w.currency === "USDT" ? (
                        " · paid by QIE"
                      ) : (
                        " · not paid yet"
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Section>
        )}

        {e.description && (
          <Section title="About">
            <Prose text={e.description} />
          </Section>
        )}

        {e.prizes.length > 0 && (
          <Section title={e.kind === "bounty" ? "Reward" : "Prizes"}>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {e.prizes.map((p, i) => (
                <li
                  key={i}
                  className="rounded border border-border bg-surface px-3 py-2 font-mono text-xs"
                >
                  <div className="text-foreground">{p.label}</div>
                  <div className="text-primary">
                    {money(p.amount, p.currency)}
                    {p.chainId && (
                      <span className="text-meta">
                        {" "}
                        on {p.chainId === 1990 ? "QIE Mainnet" : "QIE Testnet"}
                      </span>
                    )}
                  </div>
                  {p.track && (
                    <div className="text-meta">
                      {e.tracks.find((t) => t.id === p.track)?.name ?? p.track}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {e.prizes.some((p) => p.currency === "USDT") && (
              <p className="font-mono text-[10px] text-meta">
                USDT prizes are paid by QIE directly.
              </p>
            )}
          </Section>
        )}

        {e.tracks.length > 0 && (
          <Section title="Tracks">
            <ul className="grid gap-2 sm:grid-cols-2">
              {e.tracks.map((t) => (
                <li key={t.id} className="rounded border border-border px-3 py-2">
                  <div className="font-mono text-xs text-foreground">{t.name}</div>
                  {t.description && (
                    <p className="mt-1 text-sm text-muted-foreground">{t.description}</p>
                  )}
                </li>
              ))}
            </ul>
          </Section>
        )}

        {e.criteria && (
          <Section title="Acceptance criteria">
            <Prose text={e.criteria} />
          </Section>
        )}
        {e.rules && (
          <Section title="Rules">
            <Prose text={e.rules} />
          </Section>
        )}

        <Section
          title={e.submissions.length && e.phase === "open" && !judge ? "Your entry" : "Entries"}
        >
          {e.submissions.length === 0 ? (
            <p className="font-mono text-xs text-meta">
              {e.phase === "open" || e.phase === "upcoming"
                ? `Entries are shown here when submissions close. ${e.entryCount} so far.`
                : "No entries."}
            </p>
          ) : (
            <ul className="grid gap-3 md:grid-cols-2">
              {e.submissions.map((s) => (
                <EntryCard key={s.id} s={s} event={e} prizes={winnerOf(s).map((w) => w.prize)} />
              ))}
            </ul>
          )}
        </Section>
      </div>
    </div>
  );
}

function TeamPanel({
  event: e,
  busy,
  onSave,
}: {
  event: EventView;
  busy: boolean;
  onSave: (team: string, invite: string[]) => void;
}) {
  const team = e.myTeam!;
  const [name, setName] = useState(team.name);
  const [invites, setInvites] = useState(team.invited.join("\n"));
  return (
    <Section title="Your team">
      <div className="space-y-2 rounded border border-border bg-surface p-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Team name (optional)">
            <input
              className={inputCls}
              value={name}
              onChange={(v) => setName(v.target.value)}
              maxLength={80}
            />
          </Field>
          <Field
            label={`Invite teammates (up to ${MAX_TEAM})`}
            hint="Teammates' emails, one per line. Each needs an account and accepts on this page while signed in; only they count as your team."
          >
            <textarea
              className={`${inputCls} min-h-[38px]`}
              value={invites}
              onChange={(v) => setInvites(v.target.value)}
            />
          </Field>
        </div>
        {team.invited.length > 0 && (
          <ul className="space-y-0.5 font-mono text-[10.5px] text-muted-foreground">
            {team.invited.map((m) => (
              <li key={m}>
                <Person address={m} />:{" "}
                {team.accepted.includes(m) ? (
                  <span className="text-success">on your team</span>
                ) : (
                  <span className="text-meta">invited, not accepted yet</span>
                )}
              </li>
            ))}
          </ul>
        )}
        <button
          disabled={busy}
          onClick={() =>
            onSave(
              name,
              invites
                .split(/[\s,]+/)
                .map((w) => w.trim())
                .filter(Boolean),
            )
          }
          className={ghostCls}
        >
          <Users className="h-3.5 w-3.5" /> Save team
        </button>
      </div>
    </Section>
  );
}

export function EntryCard({
  s,
  event,
  prizes,
}: {
  s: SubmissionView;
  event: EventView;
  prizes: string[];
}) {
  const net = slugForChainId(s.chainId);
  const track = event.tracks.find((t) => t.id === s.track);
  return (
    <li className="rounded border border-border bg-surface p-3">
      <div className="flex items-start justify-between gap-2">
        <span className="font-mono text-sm font-semibold text-foreground">{s.title}</span>
        {prizes.map((p) => (
          <span
            key={p}
            className="rounded border border-primary/40 px-1.5 py-0.5 font-mono text-[10px] text-primary"
          >
            {p}
          </span>
        ))}
      </div>
      <div className="mt-0.5 font-mono text-[10.5px] text-meta">
        {s.team || <Person address={s.wallet ?? s.entrant} />}
        {s.members.length > 0 && ` · team of ${s.members.length + 1}`}
        {track ? ` · ${track.name}` : ""}
        {s.claim && (
          <span
            className={
              s.claim.status === "accepted"
                ? "text-success"
                : s.claim.status === "rejected"
                  ? "text-danger"
                  : "text-meta"
            }
          >
            {" · claim "}
            {s.claim.status}
          </span>
        )}
      </div>
      {s.tagline && <p className="mt-2 text-sm text-muted-foreground">{s.tagline}</p>}
      <p className="mt-2 line-clamp-4 whitespace-pre-wrap text-sm text-foreground">
        {s.description}
      </p>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10.5px]">
        <Link
          to="/explorer/$network/address/$hash"
          params={{ network: net, hash: s.contract }}
          className="text-primary hover:underline"
        >
          Contract {truncateAddress(s.contract)}
        </Link>
        {s.appUrl && <OutLink href={s.appUrl}>Live app</OutLink>}
        {s.repoUrl && <OutLink href={s.repoUrl}>Code</OutLink>}
        {s.videoUrl && <OutLink href={s.videoUrl}>Video</OutLink>}
      </div>
    </li>
  );
}
