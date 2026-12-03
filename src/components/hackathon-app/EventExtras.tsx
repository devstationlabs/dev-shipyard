import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Check, Megaphone, Search, Trash2, User, UserCheck, Users, X } from "lucide-react";
import { Person } from "./Person";
import { TeamAvatar } from "./Teams";
import { card, pill, tint } from "./summit-styles";
import { inputCls } from "@/components/hackathons/bits";
import { relative, utc, when } from "@/lib/hackathons/format";
import { useMyTeams } from "@/lib/hackathons/client";
import { MAX_TEAM, type EventView, type RegistrationInput } from "@/lib/hackathons/model";
import { eventRegistrationFromTeam } from "@/lib/hackathons/teams";
import { useMe } from "@/lib/users/client";
import { cn } from "@/lib/utils";
import { DialogPanel } from "@/components/shared/Dialog";

// The parts of a hackathon's page beyond its overview: the tab bar,
// registering (solo, as a new team or as one of your standing teams), the
// registration window, the timeline, looking for teammates, the participants
// list and organisers' updates.

export const EVENT_TABS = ["overview", "participants", "projects", "updates"] as const;
export type EventTab = (typeof EVENT_TABS)[number];
/** The tabs' names; "projects" stays the address of the Builds tab. */
const TAB_LABEL: Record<EventTab, string> = {
  overview: "Overview",
  participants: "Participants",
  projects: "Builds",
  updates: "Updates",
};

/** An action on the event: true when it was done, false when it failed (the
 *  error has been shown), so a form keeps what was typed. */
type Act = (body: Record<string, unknown>, done: string) => Promise<boolean>;

export function EventTabs({ e, tab }: { e: EventView; tab: EventTab }) {
  const count: Record<EventTab, number | null> = {
    overview: null,
    participants: e.participantCount,
    projects: e.entryCount,
    updates: e.updates?.length ?? 0,
  };
  return (
    <nav
      className="sticky top-16 z-30 border-b border-border bg-background/85 backdrop-blur-md"
      aria-label="Event sections"
    >
      <div className="mx-auto flex max-w-4xl gap-1 overflow-x-auto px-4 py-2 sm:px-6">
        {EVENT_TABS.map((t) => (
          <Link
            key={t}
            to="/hackathons/$id"
            params={{ id: e.id }}
            search={{ tab: t === "overview" ? undefined : t }}
            replace
            resetScroll={false}
            className={cn(
              "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-1.5 text-sm transition",
              tab === t
                ? "bg-foreground font-medium text-background"
                : "text-muted-foreground hover:bg-surface hover:text-foreground",
            )}
          >
            {TAB_LABEL[t]}
            {count[t] !== null && count[t]! > 0 && (
              <span
                className={cn(
                  "rounded-full px-1.5 text-[11.5px] tabular-nums",
                  tab === t ? "bg-background/20" : "bg-surface-2",
                )}
              >
                {count[t]}
              </span>
            )}
          </Link>
        ))}
      </div>
    </nav>
  );
}

const splitPeople = (raw: string) =>
  raw
    .split(/[\s,]+/)
    .map((w) => w.trim())
    .filter(Boolean);

/** Under the hero's buttons when registration has closed and the viewer is
 *  not registered: when it closed, and that only those who registered in
 *  time take part. Nothing once submissions have closed too. */
export function RegistrationClosedNote({ event: e }: { event: EventView }) {
  if (e.phase !== "upcoming" && e.phase !== "open") return null;
  return (
    <p className="mx-auto mt-3 max-w-md text-xs text-white/60" title={utc(e.registrationClosesAt)}>
      Registration closed {when(e.registrationClosesAt)}. Only people who registered in time can
      submit{e.phase === "open" ? `, until ${when(e.deadline)}` : ""}.
    </p>
  );
}

/** The event's dates as a timeline: submissions opening, registration
 *  closing (when it closes before the deadline), the deadline and results. */
export function EventTimeline({ event: e }: { event: EventView }) {
  const now = Date.now();
  const steps = [
    {
      at: e.startsAt,
      label: "Submissions open",
      text: "Registered builders can submit from here.",
    },
    ...(e.registrationEndsAt
      ? [
          {
            at: e.registrationEndsAt,
            label: "Registration closes",
            text: "Nobody new can register or join a team after this. Registered builders keep building.",
          },
        ]
      : []),
    {
      at: e.deadline,
      label: "Submission deadline",
      text: e.registrationEndsAt
        ? "Last moment to submit or edit an entry."
        : "Registration and submissions close.",
    },
    ...(e.resultsBy
      ? [{ at: e.resultsBy, label: "Results", text: "Winners are announced by then." }]
      : []),
  ].sort((a, b) => a.at - b.at);
  const next = steps.find((s) => s.at > now);
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-medium tracking-tight text-foreground">Timeline</h2>
      <ol className={cn(card, "p-3 sm:p-4")}>
        {steps.map((m, i) => {
          const done = m.at <= now;
          const c = tint(i);
          return (
            <li key={m.label} className="flex gap-3 py-1.5 sm:gap-5">
              <div
                className="w-16 shrink-0 pt-3 text-right font-mono text-xs text-meta sm:w-28"
                title={utc(m.at)}
              >
                {new Date(m.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
              </div>
              <div
                className={cn(
                  "min-w-0 flex-1 rounded-xl px-4 py-3",
                  next === m && "ring-2 ring-primary",
                  done && "opacity-60",
                )}
                style={{ background: c.bg }}
              >
                <div
                  className="flex items-center gap-2 text-xs font-medium"
                  style={{ color: c.ink }}
                >
                  {done ? "Done" : next === m ? "Next" : "Coming up"}
                  {done && <Check className="h-3.5 w-3.5" />}
                </div>
                <div className="mt-0.5 text-[15.5px] font-medium text-foreground">{m.label}</div>
                <div className="text-xs text-muted-foreground" title={utc(m.at)}>
                  {when(m.at)}
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{m.text}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

type Mode = "solo" | "team" | "standing";

/** Registering: going solo, creating a team, or registering as one of your
 *  standing teams (its name and members fill the event team in; each member
 *  still accepts the event's invitation). Joining someone else's team is
 *  accepting an invitation. Optionally, saying you are looking for
 *  teammates. */
export function RegisterDialog({
  event: e,
  busy,
  onClose,
  onRegister,
}: {
  event: EventView;
  busy: boolean;
  onClose: () => void;
  onRegister: (registration: RegistrationInput) => Promise<void>;
}) {
  const me = useMe();
  const myTeams = useMyTeams(!!me.data?.user);
  // The teams you own first: those are the ones you register with.
  const teams = [...(myTeams.data?.teams ?? [])].sort(
    (a, b) => Number(b.role === "owner") - Number(a.role === "owner"),
  );
  const [mode, setMode] = useState<Mode>("solo");
  const [team, setTeam] = useState("");
  const [invite, setInvite] = useState("");
  const [standing, setStanding] = useState("");
  const [seeking, setSeeking] = useState(false);
  const [pitch, setPitch] = useState("");
  const chosen = teams.find((t) => t.id === standing);
  /** Fill the event team in from one of your teams: its name, and its
   *  members' emails (account ids where an email is not known). */
  const fillFromTeam = (id: string) => {
    setStanding(id);
    const t = teams.find((x) => x.id === id);
    if (!t || !me.data?.user) return;
    const reg = eventRegistrationFromTeam(t, me.data.user.id);
    setTeam(reg.team);
    setInvite(reg.invite.map((p) => t.emails[p] ?? p).join("\n"));
  };
  const pick = (m: Mode) => {
    setMode(m);
    if (m === "standing" && !standing && teams[0]) fillFromTeam(teams[0].id);
  };
  const option = (m: Mode, Icon: typeof User, title: string, body: string) => (
    <button
      type="button"
      onClick={() => pick(m)}
      aria-pressed={mode === m}
      className={cn(
        "flex-1 rounded-2xl border p-4 text-left transition",
        mode === m
          ? "border-primary bg-primary/5 ring-2 ring-primary/20"
          : "border-border hover:bg-surface-2/50",
      )}
    >
      <Icon className={cn("h-5 w-5", mode === m ? "text-primary" : "text-meta")} />
      <div className="mt-3 text-[15.5px] font-medium text-foreground">{title}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{body}</div>
    </button>
  );
  return (
    <DialogPanel
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 backdrop-blur-sm sm:items-center"
      label={`Register for ${e.title}`}
      onClose={onClose}
      onClick={onClose}
    >
      <div
        className={cn(card, "max-h-[90vh] w-full max-w-lg overflow-y-auto p-6")}
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-medium text-foreground">Register for {e.title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Registration closes{" "}
              <span title={utc(e.registrationClosesAt)}>{when(e.registrationClosesAt)}</span>. You
              can change your team until then.
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-full p-1.5 text-meta hover:bg-surface-2"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          {option("solo", User, "Go solo", "Enter on your own. You can add teammates later.")}
          {option("team", Users, "Create a team", `Name it and invite up to ${MAX_TEAM} people.`)}
          {teams.length > 0 &&
            option(
              "standing",
              UserCheck,
              "Register as a team",
              "One of your teams. Its members are invited.",
            )}
        </div>
        {mode === "standing" && (
          <div className="mt-4 space-y-2">
            <label className="block text-sm font-medium text-foreground" htmlFor="standing-team">
              Register as one of your teams
            </label>
            <div className="flex items-center gap-3">
              {chosen && (
                <TeamAvatar
                  name={chosen.name}
                  color={chosen.color}
                  logo={chosen.logo}
                  className="h-10 w-10 text-xs"
                />
              )}
              <select
                id="standing-team"
                className={inputCls}
                value={standing}
                onChange={(v) => fillFromTeam(v.target.value)}
              >
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({1 + t.members.length} {t.members.length === 0 ? "person" : "people"})
                  </option>
                ))}
              </select>
            </div>
            <p className="text-xs text-muted-foreground">
              The event team takes its name and everyone on it is invited. Each person still accepts
              the invitation on this page. Change the name or the list below if you like.
            </p>
          </div>
        )}
        {(mode === "team" || mode === "standing") && (
          <div className="mt-4 space-y-3">
            <input
              className={inputCls}
              value={team}
              onChange={(v) => setTeam(v.target.value)}
              maxLength={80}
              placeholder="Team name"
              aria-label="Team name"
            />
            <textarea
              className={cn(inputCls, "min-h-[80px]")}
              value={invite}
              onChange={(v) => setInvite(v.target.value)}
              placeholder="Teammates' emails, one per line"
              aria-label="Teammates' emails"
            />
            <p className="text-xs text-muted-foreground">
              Each teammate needs an account and accepts the invitation on this page.
            </p>
          </div>
        )}
        {e.invites.length > 0 && (
          <p className="mt-4 rounded-xl bg-info/5 p-3 text-sm text-info">
            You have {e.invites.length} team {e.invites.length === 1 ? "invitation" : "invitations"}
            . To join a team instead, accept it on the overview.
          </p>
        )}
        <label className="mt-5 flex items-start gap-3 rounded-xl bg-surface-2/70 p-4">
          <input
            type="checkbox"
            checked={seeking}
            onChange={(v) => setSeeking(v.target.checked)}
            className="mt-0.5 h-4 w-4 accent-[var(--color-primary)]"
          />
          <span>
            <span className="block text-sm font-medium text-foreground">
              I'm looking for teammates
            </span>
            <span className="block text-xs text-muted-foreground">
              Show me on the participants list so others can find me.
            </span>
          </span>
        </label>
        {seeking && (
          <input
            className={cn(inputCls, "mt-2")}
            value={pitch}
            onChange={(v) => setPitch(v.target.value)}
            maxLength={280}
            placeholder="A line about you: skills, what you want to build"
            aria-label="About you"
          />
        )}
        <button
          disabled={busy}
          onClick={() =>
            onRegister({
              ...(mode !== "solo" ? { team, invite: splitPeople(invite) } : {}),
              seeking,
              ...(seeking ? { pitch } : {}),
            })
          }
          className={cn(pill.primary, "mt-6 w-full")}
        >
          {mode === "solo"
            ? "Register solo"
            : mode === "standing" && chosen
              ? `Register as ${team.trim() || chosen.name}`
              : "Register and invite"}
        </button>
      </div>
    </DialogPanel>
  );
}

/** For a registered participant: show or hide yourself as looking for
 *  teammates. */
export function SeekingPanel({
  event: e,
  busy,
  act,
}: {
  event: EventView;
  busy: boolean;
  act: Act;
}) {
  const mine = e.mySeeking!;
  const [pitch, setPitch] = useState(mine.pitch);
  return (
    <section className={cn(card, "p-5")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15.5px] font-medium text-foreground">Looking for teammates?</h2>
          <p className="text-sm text-muted-foreground">
            {mine.seeking
              ? "You're shown as looking for teammates on the participants list."
              : "Say so, and you'll be shown on the participants list."}
          </p>
        </div>
        <button
          disabled={busy}
          onClick={() =>
            act(
              { action: "seeking", seeking: !mine.seeking, pitch },
              mine.seeking ? "Hidden from the list" : "You're on the list",
            )
          }
          className={cn(mine.seeking ? pill.light : pill.dark, "py-2")}
        >
          {mine.seeking ? "Stop looking" : "I'm looking"}
        </button>
      </div>
      <div className="mt-3 flex gap-2">
        <input
          className={inputCls}
          value={pitch}
          onChange={(v) => setPitch(v.target.value)}
          maxLength={280}
          placeholder="A line about you: skills, what you want to build"
          aria-label="About you"
        />
        {pitch !== mine.pitch && (
          <button
            disabled={busy}
            onClick={() => act({ action: "seeking", seeking: mine.seeking, pitch }, "Saved")}
            className={cn(pill.light, "shrink-0 py-2")}
          >
            Save
          </button>
        )}
      </div>
    </section>
  );
}

export function Participants({ event: e }: { event: EventView }) {
  const [onlySeeking, setOnlySeeking] = useState(false);
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const list = (e.participants ?? [])
    .filter((p) => !onlySeeking || p.seeking)
    .filter(
      (p) =>
        !needle || p.team.toLowerCase().includes(needle) || p.pitch.toLowerCase().includes(needle),
    );
  const seekingCount = (e.participants ?? []).filter((p) => p.seeking).length;
  return (
    <section>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-2xl font-medium tracking-tight text-foreground">
          {e.participantCount} {e.participantCount === 1 ? "participant" : "participants"}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-meta" />
            <input
              value={q}
              onChange={(v) => setQ(v.target.value)}
              placeholder="Search skills or teams"
              aria-label="Search participants"
              className="w-52 rounded-full border border-border bg-surface py-1.5 pl-8 pr-3 text-sm text-foreground placeholder:text-meta focus:border-primary focus:outline-none"
            />
          </label>
          <button
            onClick={() => setOnlySeeking((v) => !v)}
            aria-pressed={onlySeeking}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-xs font-medium transition",
              onlySeeking
                ? "bg-foreground text-background"
                : "bg-surface text-muted-foreground ring-1 ring-inset ring-border hover:text-foreground",
            )}
          >
            Looking for teammates · {seekingCount}
          </button>
        </div>
      </div>
      {list.length === 0 ? (
        <p className={cn(card, "mt-6 p-8 text-center text-sm text-muted-foreground")}>
          {onlySeeking || needle ? "Nobody matches that." : "Nobody has registered yet."}
        </p>
      ) : (
        <ul className="mt-6 grid gap-3 sm:grid-cols-2">
          {list.map((p) => (
            <li key={p.id} className={cn(card, "p-4")}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <Person address={p.id} className="text-[15.5px] font-medium text-foreground" />
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {p.team ? `${p.team} · ` : ""}
                    {p.teamSize > 1 ? `team of ${p.teamSize}` : "solo"}
                    {p.submitted ? " · submitted" : ""}
                  </div>
                </div>
                {p.seeking && (
                  <span className="shrink-0 rounded-full bg-success/10 px-2.5 py-0.5 text-xs font-medium text-success">
                    Looking for teammates
                  </span>
                )}
              </div>
              {p.pitch && <p className="mt-2 text-sm text-foreground">{p.pitch}</p>}
              {p.members.length > 0 && (
                <div className="mt-2 text-xs text-muted-foreground">
                  With{" "}
                  {p.members.map((m, i) => (
                    <span key={m}>
                      {i > 0 && ", "}
                      <Person address={m} className="text-foreground" />
                    </span>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-xs text-meta">
        Want someone on your team? Open their profile to see how to reach them, then invite them by
        email from your team panel.
      </p>
    </section>
  );
}

export function Updates({ event: e, busy, act }: { event: EventView; busy: boolean; act: Act }) {
  const organiser = e.role === "organiser";
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const updates = e.updates ?? [];
  return (
    <section className="space-y-6">
      <h2 className="text-2xl font-medium tracking-tight text-foreground">Updates</h2>
      {organiser && (
        <div className={cn(card, "space-y-3 p-5")}>
          <div className="flex items-center gap-2 text-sm font-medium text-foreground">
            <Megaphone className="h-4 w-4 text-primary" /> Post an update
          </div>
          <input
            className={inputCls}
            value={title}
            onChange={(v) => setTitle(v.target.value)}
            maxLength={120}
            placeholder="Title"
            aria-label="Update title"
          />
          <textarea
            className={cn(inputCls, "min-h-[120px]")}
            value={body}
            onChange={(v) => setBody(v.target.value)}
            maxLength={4000}
            placeholder="What participants should know"
            aria-label="Update text"
          />
          <button
            disabled={busy || title.trim().length < 3 || !body.trim()}
            onClick={async () => {
              // Keep the draft unless it was posted.
              if (!(await act({ action: "post-update", update: { title, body } }, "Update posted")))
                return;
              setTitle("");
              setBody("");
            }}
            className={cn(pill.primary, "py-2 disabled:opacity-50")}
          >
            Post update
          </button>
        </div>
      )}
      {updates.length === 0 ? (
        <p className={cn(card, "p-8 text-center text-sm text-muted-foreground")}>
          No updates from the organisers yet.
        </p>
      ) : (
        <ol className="space-y-3">
          {updates.map((u) => (
            <li key={u.id} className={cn(card, "p-5")}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-medium text-foreground">{u.title}</h3>
                  <div className="mt-0.5 text-xs text-meta" title={when(u.at)}>
                    <Person address={u.by} /> · {relative(u.at)}
                  </div>
                </div>
                {organiser && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      if (confirm("Delete this update?"))
                        void act({ action: "delete-update", updateId: u.id }, "Update deleted");
                    }}
                    aria-label="Delete update"
                    className="rounded-full p-1.5 text-meta hover:bg-surface-2 hover:text-danger"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
              <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                {u.body}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
