import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Cover } from "@/components/hackathon-app/Cover";
import { useState, type ReactNode } from "react";
import { z } from "zod";
import {
  EVENT_TABS,
  EventTabs,
  EventTimeline,
  Participants,
  RegisterDialog,
  RegistrationClosedNote,
  SeekingPanel,
  Updates,
} from "@/components/hackathon-app/EventExtras";
import { useMe } from "@/lib/users/client";
import { featuredById } from "@/lib/hackathons/featured";
import { FeaturedEvent } from "@/components/hackathon-app/FeaturedEvent";
import { toast } from "sonner";
import {
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  Gavel,
  Globe,
  Lock,
  LogOut,
  Pencil,
  Send,
  Trophy,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { Hero, HeroBadge, HeroMeta, PhaseStatus } from "@/components/hackathon-app/summit";
import {
  BuildsPrivate,
  BuildsVisibility,
  PRIVATE_NOTE,
  UNLISTED_NOTE,
  StatusActions,
  StatusFilters,
  type StatusFilter,
} from "@/components/hackathon-app/Builds";
import { STATUS_LABEL, StatusPill } from "@/components/hackathon-app/StatusPill";
import { pill } from "@/components/hackathon-app/summit-styles";
import { cn } from "@/lib/utils";
import { SignInHint } from "@/components/hackathons/SignIn";
import { Person } from "@/components/hackathon-app/Person";
import {
  Field,
  OutLink,
  Prose,
  Section,
  buttonCls,
  ghostCls,
  inputCls,
} from "@/components/hackathons/bits";
import { money, participantsLabel, relative, utc, when } from "@/lib/hackathons/format";
import { hackathonAction, useHackathon, useRefreshHackathon } from "@/lib/hackathons/client";
import { MAX_TEAM, PHASE_LABEL, type EventView, type SubmissionView } from "@/lib/hackathons/model";
import { slugForChainId } from "@/lib/explorer/network";
import { chainConfig } from "@/lib/chains";
import { truncateAddress, truncateHash } from "@/lib/wallet";
import { Loading } from "@/components/shared/Loading";

export const Route = createFileRoute("/hackathons/$id/")({
  head: ({ params }) => ({
    meta: [
      {
        title: `${featuredById(params.id)?.title ?? "Hackathon"} · DevStation Hackathons`,
      },
    ],
  }),
  validateSearch: z.object({ tab: z.enum(EVENT_TABS).optional().catch(undefined) }),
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
  if (q.isLoading)
    return (
      <Hero>
        <Loading label="Loading hackathon" className="py-24" />
      </Hero>
    );
  if (q.isError || !q.data)
    return (
      <Hero>
        <div className="mx-auto max-w-xl pb-16 text-center">
          <h1 className="text-4xl font-medium tracking-tight">Not found</h1>
          <p className="mt-3 text-white/70">
            {(q.error as Error)?.message ?? "This event does not exist."}
          </p>
          <Link to="/hackathons" className={cn(pill.glass, "mt-8")}>
            All hackathons
          </Link>
        </div>
      </Hero>
    );
  return <EventBody event={q.data.event} viewer={q.data.viewer} />;
}

/** The hero status's detail: the next date that matters in this phase. */
function phaseDetail(e: EventView): string | undefined {
  if (e.phase === "upcoming") return `Opens ${when(e.startsAt)}`;
  if (e.phase === "open") return `Deadline ${when(e.deadline)}`;
  if (e.phase === "judging" && e.resultsBy) return `Results by ${when(e.resultsBy)}`;
  return undefined;
}

function EventBody({ event: e, viewer }: { event: EventView; viewer: string | null }) {
  const me = useMe();
  const navigate = useNavigate();
  const refresh = useRefreshHackathon();
  const [busy, setBusy] = useState(false);
  // Registration has its own window (model.ts): open from publication until
  // registrationEndsAt, or the deadline when the organisers set none.
  const regOpen = e.registrationOpen && !e.external;
  const judge = e.role === "judge" || e.role === "organiser";
  // Organisers and judges run the event; they do not enter it (model.ts).
  const canJoin = regOpen && !e.registered && !judge;
  // Registration has closed and this viewer is not in: a calm closed state
  // instead of Register and Submit. External events register elsewhere.
  const closedToMe = !regOpen && !e.registered && !e.external && !judge;

  /** Do an action on this event. True when it was done; false when it was
   *  not (the error is shown), so a form can keep what was typed. */
  const act = async (body: Record<string, unknown>, done: string): Promise<boolean> => {
    if (!me.data?.user) {
      void navigate({ to: "/hackathons/signin", search: { next: `/hackathons/${e.id}` } });
      return false;
    }
    setBusy(true);
    try {
      await hackathonAction({ id: e.id, ...body });
      toast.success(done);
      refresh(e.id);
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const { tab = "overview" } = Route.useSearch();
  const [registering, setRegistering] = useState(false);
  const [buildFilter, setBuildFilter] = useState<StatusFilter>("all");
  const organiser = e.role === "organiser";
  const builds = e.submissions.filter((s) => buildFilter === "all" || s.status === buildFilter);
  const join = () => {
    if (!me.data?.user) {
      void navigate({ to: "/hackathons/signin", search: { next: `/hackathons/${e.id}` } });
      return;
    }
    setRegistering(true);
  };

  const winnerOf = (s: SubmissionView) => e.winners.filter((w) => w.submissionId === s.id);

  return (
    <div>
      <Hero>
        <div className="mx-auto max-w-4xl text-center">
          <PhaseStatus phase={e.phase} label={PHASE_LABEL[e.phase]} detail={phaseDetail(e)} />
          <div className="mt-4">
            <HeroBadge>
              <span className="pl-2">
                {e.kind === "bounty" ? "Bounty" : "Hackathon"} by{" "}
                {e.hostUrl ? (
                  <a
                    href={e.hostUrl}
                    target="_blank"
                    rel="noopener noreferrer nofollow ugc"
                    className="underline"
                  >
                    {e.host}
                  </a>
                ) : (
                  e.host
                )}
              </span>
            </HeroBadge>
          </div>
          <h1 className="mt-7 text-balance text-[40.5px] font-medium leading-[1.04] tracking-[-0.03em] sm:text-6xl lg:text-7xl">
            {e.title}
          </h1>
          {e.tagline && (
            <p className="mx-auto mt-5 max-w-xl text-pretty text-base leading-relaxed text-white/75 sm:text-lg">
              {e.tagline}
            </p>
          )}
          <div className="mt-9 flex flex-wrap justify-center gap-3">
            {canJoin && (
              <button
                onClick={join}
                disabled={busy}
                className={cn(pill.primary, "disabled:opacity-60")}
              >
                <UserPlus className="h-4 w-4" />
                {e.kind === "bounty" ? "Take on this bounty" : "Register for this hackathon"}
              </button>
            )}
            {closedToMe && e.phase !== "draft" && (
              <button
                type="button"
                disabled
                aria-disabled="true"
                className={cn(pill.glass, "cursor-not-allowed opacity-70 hover:bg-white/15")}
              >
                Registration closed
              </button>
            )}
            {e.registered && e.phase !== "ended" && (
              <span className={cn(pill.glass, "cursor-default")}>
                <CheckCircle2 className="h-4 w-4 text-success" /> You're registered
              </span>
            )}
            {e.phase === "open" && e.registered && !e.memberOf && (
              <Link to="/hackathons/$id/submit" params={{ id: e.id }} className={pill.primary}>
                <Send className="h-4 w-4" />{" "}
                {e.mine
                  ? "Edit your entry"
                  : e.kind === "bounty"
                    ? "Submit a claim"
                    : "Submit a project"}
              </Link>
            )}
            {judge && (
              <Link to="/hackathons/$id/judge" params={{ id: e.id }} className={pill.glass}>
                <Gavel className="h-4 w-4" /> {e.role === "organiser" ? "Judge and award" : "Judge"}
              </Link>
            )}
            {e.role === "organiser" && !e.winnersPublishedAt && (
              <Link to="/hackathons/new" search={{ edit: e.id }} className={pill.glass}>
                <Pencil className="h-4 w-4" /> Edit event
              </Link>
            )}
          </div>
          {closedToMe && <RegistrationClosedNote event={e} />}
        </div>
        <HeroMeta
          items={[
            {
              icon: <CalendarDays />,
              text: (
                <span title={utc(e.deadline)}>
                  {e.phase === "upcoming"
                    ? `Opens ${when(e.startsAt)}`
                    : `Deadline ${when(e.deadline)} (${relative(e.deadline)})`}
                </span>
              ),
            },
            ...(e.registrationEndsAt && e.phase !== "ended" && e.phase !== "draft"
              ? [
                  {
                    icon: <CalendarClock />,
                    text: (
                      <span title={utc(e.registrationEndsAt)}>
                        {e.registrationOpen
                          ? `Registration closes ${when(e.registrationEndsAt)}`
                          : `Registration closed ${when(e.registrationEndsAt)}`}
                      </span>
                    ),
                  },
                ]
              : []),
            {
              icon: <Globe />,
              text: e.chains.map((c) => (c === 1990 ? "QIE Mainnet" : "QIE Testnet")).join(" or "),
            },
            {
              icon: <Users />,
              text:
                e.entryCount === null
                  ? participantsLabel(e.participantCount)
                  : `${participantsLabel(e.participantCount)} · ${e.entryCount} ${e.entryCount === 1 ? "entry" : "entries"}`,
            },
            ...(e.resultsBy ? [{ icon: <Trophy />, text: `Results by ${when(e.resultsBy)}` }] : []),
          ]}
        />
      </Hero>
      <EventTabs e={e} tab={tab} />
      <div className="mx-auto max-w-4xl space-y-12 px-4 py-12 sm:px-6">
        <SignInHint viewer={viewer} eventId={e.id} />
        {tab === "overview" && (
          <>
            {e.invites.length > 0 && regOpen && (
              <Section title="Team invitations">
                <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
                  {e.invites.map((inv) => (
                    <li
                      key={inv.from}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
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
              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-muted-foreground">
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
                title={
                  e.winnersPublishedAt ? "Winners" : "Winners (draft, only organisers see this)"
                }
              >
                <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
                  {e.winners.map((w) => {
                    const s = e.submissions.find((x) => x.id === w.submissionId);
                    return (
                      <li
                        key={w.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
                      >
                        <span>
                          <span className="text-primary">{w.prize}</span> ·{" "}
                          <span className="text-foreground">{s?.title ?? "entry"}</span>{" "}
                          {s && (
                            <Person
                              address={s.wallet ?? s.entrant}
                              className="text-muted-foreground"
                            />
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

            <EventTimeline event={e} />

            {e.prizes.length > 0 && (
              <Section title={e.kind === "bounty" ? "Reward" : "Prizes"}>
                <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {e.prizes.map((p, i) => (
                    <li
                      key={i}
                      className="rounded-2xl border border-border bg-surface px-4 py-3 text-sm"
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
                  <p className="text-xs text-meta">USDT prizes are paid by QIE directly.</p>
                )}
              </Section>
            )}

            {e.tracks.length > 0 && (
              <Section title="Tracks">
                <ul className="grid gap-2 sm:grid-cols-2">
                  {e.tracks.map((t) => (
                    <li
                      key={t.id}
                      className="rounded-2xl border border-border bg-surface px-4 py-3"
                    >
                      <div className="text-[15.5px] font-medium text-foreground">{t.name}</div>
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
            {e.registered && regOpen && !e.memberOf && e.mySeeking && (
              <SeekingPanel event={e} busy={busy} act={act} />
            )}
          </>
        )}
        {tab === "projects" && (
          <Section title="Builds">
            {e.role === "organiser" && !e.external && (
              <BuildsVisibility
                isPublic={e.entriesPublic}
                busy={busy}
                whoSees="organisers, judges and each team"
                stillOpen={e.phase === "open" || e.phase === "upcoming"}
                onChange={(on) =>
                  act(
                    { action: "entries-visibility", public: on },
                    on ? "Builds are public" : "Builds are private",
                  )
                }
              />
            )}
            {!e.entriesPublic && !judge && (
              <BuildsPrivate>
                {e.mine || e.memberOf
                  ? "Your team's build is listed below. Only your team sees it for now."
                  : undefined}
              </BuildsPrivate>
            )}
            {organiser && e.submissions.length > 0 && (
              <StatusFilters
                statuses={e.submissions.map((s) => s.status)}
                value={buildFilter}
                onChange={setBuildFilter}
              />
            )}
            {e.submissions.length === 0 ? (
              (e.entriesPublic || judge) && (
                <p className="text-sm text-muted-foreground">
                  {judge || organiser
                    ? "No builds yet."
                    : "Shortlisted builds and winners will appear here."}
                </p>
              )
            ) : builds.length === 0 ? (
              <p className="font-mono text-xs text-meta">No builds with this status.</p>
            ) : (
              <ul className="grid gap-3 md:grid-cols-2">
                {builds.map((s) => {
                  const prizes = winnerOf(s).map((w) => w.prize);
                  return (
                    <EntryCard
                      key={s.id}
                      s={s}
                      event={e}
                      prizes={prizes}
                      note={
                        judge || organiser || prizes.length
                          ? undefined
                          : !e.entriesPublic
                            ? PRIVATE_NOTE
                            : s.status === "submitted"
                              ? UNLISTED_NOTE
                              : undefined
                      }
                      actions={
                        organiser && !e.external ? (
                          <StatusActions
                            status={s.status}
                            busy={busy}
                            onChange={(status) =>
                              act(
                                { action: "status", status: { submissionId: s.id, status } },
                                `Marked ${STATUS_LABEL[status].toLowerCase()}`,
                              )
                            }
                            winner={
                              <Link
                                to="/hackathons/$id/judge"
                                params={{ id: e.id }}
                                className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-1 text-xs font-medium text-foreground transition hover:bg-surface-2"
                              >
                                <Trophy className="h-3 w-3" /> Mark as winner
                              </Link>
                            }
                          />
                        ) : undefined
                      }
                    />
                  );
                })}
              </ul>
            )}
          </Section>
        )}
        {tab === "participants" && <Participants event={e} />}
        {tab === "updates" && <Updates event={e} busy={busy} act={act} />}
      </div>
      {registering && (
        <RegisterDialog
          event={e}
          busy={busy}
          onClose={() => setRegistering(false)}
          onRegister={async (registration) => {
            if (await act({ action: "register", registration }, `You're registered for ${e.title}`))
              setRegistering(false);
          }}
        />
      )}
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
          <ul className="space-y-0.5 font-mono text-[11px] text-muted-foreground">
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
  note,
  actions,
}: {
  s: SubmissionView;
  event: EventView;
  prizes: string[];
  /** A marker under the title, e.g. still private. */
  note?: string;
  /** The host's review buttons. */
  actions?: ReactNode;
}) {
  const net = slugForChainId(s.chainId);
  const track = event.tracks.find((t) => t.id === s.track);
  return (
    <li className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
      {s.projectId ? (
        <Link to="/hackathons/p/$projectId" params={{ projectId: s.projectId }} tabIndex={-1}>
          <Cover image={s.image || undefined} title={s.title} />
        </Link>
      ) : (
        <Cover image={s.image || undefined} title={s.title} />
      )}
      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-2">
          {s.projectId ? (
            <Link
              to="/hackathons/p/$projectId"
              params={{ projectId: s.projectId }}
              className="font-semibold text-foreground hover:text-primary"
            >
              {s.title}
            </Link>
          ) : (
            <span className="font-semibold text-foreground">{s.title}</span>
          )}
          {s.status && <StatusPill status={s.status} className="ml-auto" />}
          {prizes.map((p) => (
            <span
              key={p}
              className="rounded border border-primary/40 px-1.5 py-0.5 font-mono text-[10.5px] text-primary"
            >
              {p}
            </span>
          ))}
        </div>
        <div className="mt-0.5 text-xs text-meta">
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
        {note && (
          <div className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            <Lock className="h-3 w-3" /> {note}
          </div>
        )}
        {s.tagline && <p className="mt-2 text-sm text-muted-foreground">{s.tagline}</p>}
        <p className="mt-2 line-clamp-4 whitespace-pre-wrap text-sm text-foreground">
          {s.description}
        </p>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px]">
          {s.contract && (
            <Link
              to="/explorer/$network/address/$hash"
              params={{ network: net, hash: s.contract }}
              className="text-primary hover:underline"
            >
              Contract {truncateAddress(s.contract)}
            </Link>
          )}
          {s.appUrl && <OutLink href={s.appUrl}>Live app</OutLink>}
          {s.repoUrl && <OutLink href={s.repoUrl}>Code</OutLink>}
          {s.videoUrl && <OutLink href={s.videoUrl}>Video</OutLink>}
        </div>
        {actions && <div className="mt-3 border-t border-border pt-3">{actions}</div>}
      </div>
    </li>
  );
}
