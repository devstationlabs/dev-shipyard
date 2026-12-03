import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ProjectLogo } from "@/components/hackathon-app/ProjectLogo";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowUpRight,
  AtSign,
  Check,
  MessageCircle,
  Send as TelegramIcon,
  Code2,
  Eye,
  EyeOff,
  Globe,
  Heart,
  Link2,
  Pencil,
  PlayCircle,
  Plus,
  Send,
  Trash2,
  Trophy,
  UserPlus,
  X,
} from "lucide-react";
import { Person } from "@/components/hackathon-app/Person";
import { Comments } from "@/components/hackathon-app/Comments";
import { StatusPill } from "@/components/hackathon-app/StatusPill";
import { Markdown } from "@/components/hackathon-app/Markdown";
import { MediaCarousel } from "@/components/hackathon-app/MediaCarousel";
import { videoEmbed } from "@/lib/hackathons/projects";
import {
  FEATURED_HACKATHONS,
  featuredPhase,
  type FeaturedHackathon,
} from "@/lib/hackathons/featured";
import { needsPayoutId, takesBuilds } from "@/lib/hackathons/featured-builds";
import { Eyebrow } from "@/components/hackathon-app/summit";
import { card, pill } from "@/components/hackathon-app/summit-styles";
import { PhaseChip, inputCls } from "@/components/hackathons/bits";
import {
  featuredBuildsAction,
  useFeaturedBuilds,
  hackathonAction,
  projectAction,
  useHackathons,
  isNotFound,
  useMyHackathons,
  useProject,
  useRefreshHackathon,
  useRefreshProjects,
  type ProjectComment,
  type ProjectEntry,
  type ProjectView,
} from "@/lib/hackathons/client";
import { useMe } from "@/lib/users/client";
import { chainConfig } from "@/lib/chains";
import { truncateAddress } from "@/lib/wallet";
import type { ListItem, Phase } from "@/lib/hackathons/model";
import { relative, when } from "@/lib/hackathons/format";
import { cn } from "@/lib/utils";
import { LoadFailed } from "@/components/hackathon-app/LoadFailed";
import { Loading } from "@/components/shared/Loading";
import { copyText } from "@/lib/clipboard";
import { DialogPanel } from "@/components/shared/Dialog";

// A project's page (a Devpost project, a DoraHacks BUIDL): what it is, the
// team, where to see it, the hackathons it was entered in and what it won.
// The team edits, invites, publishes and submits it to hackathons from here.

export const Route = createFileRoute("/hackathons/p/$projectId/")({
  head: () => ({ meta: [{ title: "Project · DevStation Hackathons" }] }),
  component: ProjectPage,
});

function ProjectPage() {
  const { projectId } = Route.useParams();
  const q = useProject(projectId);
  if (q.isLoading)
    return (
      <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
        <Loading label="Loading project" />
      </div>
    );
  // Not found only when the server says so; any other failure can be retried.
  if (!q.data && q.isError && !isNotFound(q.error))
    return (
      <div className="mx-auto max-w-xl px-4 py-24">
        <LoadFailed what="this project" error={q.error} onRetry={() => void q.refetch()} />
      </div>
    );
  if (!q.data)
    return (
      <div className="mx-auto max-w-xl px-4 py-24 text-center">
        <h1 className="text-3xl font-medium text-foreground">Project not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          It may be a draft you cannot see, or it was deleted.
        </p>
        <Link to="/hackathons/projects" className={cn(pill.dark, "mt-6")}>
          Browse projects
        </Link>
      </div>
    );
  return (
    <ProjectBody p={q.data.project} entries={q.data.entries} comments={q.data.comments ?? []} />
  );
}

function ProjectBody({
  p,
  entries,
  comments,
}: {
  p: ProjectView;
  entries: ProjectEntry[];
  comments: ProjectComment[];
}) {
  const me = useMe();
  const navigate = useNavigate();
  const refresh = useRefreshProjects();
  const [busy, setBusy] = useState(false);
  const [submitOpen, setSubmitOpen] = useState(false);
  const team = p.role !== "viewer";
  const owner = p.role === "owner";
  const signedIn = !!me.data?.user;
  const invitedMe = !team && signedIn && p.invited.length > 0;

  const act = async (body: Record<string, unknown>, done: string) => {
    if (!signedIn) {
      void navigate({ to: "/hackathons/signin", search: { next: `/hackathons/p/${p.id}` } });
      return;
    }
    setBusy(true);
    try {
      const saved = await projectAction({ id: p.id, ...body });
      refresh(p.id);
      toast.success(done);
      if (!saved) void navigate({ to: "/hackathons/me" });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const explorer = p.chainId && p.contract ? chainConfig(p.chainId).explorerUrl : null;
  const video = p.videoUrl ? videoEmbed(p.videoUrl) : null;

  return (
    <div className="pb-20">
      {/* Header */}
      <div className="border-b border-border bg-surface">
        <div className="mx-auto max-w-6xl px-4 pb-8 pt-10 sm:px-6 sm:pt-14">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Link to="/hackathons/projects" className="hover:text-foreground">
              Projects
            </Link>
            <span>/</span>
            <span className="truncate text-foreground">{p.title}</span>
          </div>
          <div className="mt-5 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                {!p.published && (
                  <span className="rounded-full bg-warning/10 px-2.5 py-1 text-xs font-medium text-warning">
                    Draft · only your team sees this
                  </span>
                )}
                {entries.some((e) => e.prize) && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                    <Trophy className="h-3.5 w-3.5" /> Winner
                  </span>
                )}
              </div>
              <div className="mt-3 flex min-w-0 items-center gap-4">
                {p.logo && (
                  <ProjectLogo
                    logo={p.logo}
                    title={p.title}
                    className="h-14 w-14 sm:h-16 sm:w-16"
                  />
                )}
                <h1 className="min-w-0 text-balance break-words text-4xl font-medium tracking-tight text-foreground sm:text-5xl">
                  {p.title}
                </h1>
              </div>
              {p.tagline && (
                <p className="mt-3 max-w-2xl text-lg text-muted-foreground">{p.tagline}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {!team && p.published && (
                <button
                  onClick={() =>
                    act({ action: "like", like: !p.liked }, p.liked ? "Unliked" : "Liked")
                  }
                  disabled={busy}
                  aria-pressed={p.liked}
                  className={cn(pill.light, p.liked && "border-primary/40 text-primary")}
                >
                  <Heart className={cn("h-4 w-4", p.liked && "fill-current")} />
                  {p.likeCount}
                </button>
              )}
              {team && p.likeCount > 0 && (
                <span className={cn(pill.light, "cursor-default")}>
                  <Heart className="h-4 w-4" /> {p.likeCount}
                </span>
              )}
              <button
                onClick={async () => {
                  if (await copyText(window.location.href)) toast.success("Link copied");
                }}
                className={pill.light}
              >
                <Link2 className="h-4 w-4" /> Share
              </button>
              {team && (
                <Link
                  to="/hackathons/p/$projectId/edit"
                  params={{ projectId: p.id }}
                  className={pill.light}
                >
                  <Pencil className="h-4 w-4" /> Edit
                </Link>
              )}
              {team && (
                <button onClick={() => setSubmitOpen(true)} className={pill.primary}>
                  <Send className="h-4 w-4" /> Submit to a hackathon
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-6xl space-y-4 px-4 pt-8 sm:px-6">
        {invitedMe && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-primary/30 bg-primary/5 px-5 py-4 text-sm">
            <UserPlus className="h-4 w-4 text-primary" />
            <span className="flex-1 text-foreground">
              <Person address={p.owner} className="font-medium" /> invited you to join this
              project's team.
            </span>
            <button
              disabled={busy}
              onClick={() => act({ action: "join" }, "You joined the team")}
              className={cn(pill.primary, "py-2")}
            >
              <Check className="h-4 w-4" /> Accept
            </button>
            <button
              disabled={busy}
              onClick={() => act({ action: "decline" }, "Invitation declined")}
              className={cn(pill.light, "py-2")}
            >
              Decline
            </button>
          </div>
        )}
        {owner && !p.published && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface px-5 py-4 text-sm shadow-sm">
            <EyeOff className="h-4 w-4 text-meta" />
            <span className="flex-1 text-muted-foreground">
              Publish it to show it in the gallery and on your profile. You can submit drafts to
              hackathons too.
            </span>
            <button
              disabled={busy}
              onClick={() => act({ action: "publish", published: true }, "Published")}
              className={cn(pill.dark, "py-2")}
            >
              <Eye className="h-4 w-4" /> Publish
            </button>
          </div>
        )}
      </div>

      <div className="mx-auto mt-6 grid max-w-6xl gap-6 px-4 sm:px-6 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6">
          <MediaCarousel title={p.title} video={video} images={p.images} />

          <section className={cn(card, "p-6 sm:p-8")}>
            <Eyebrow>Description</Eyebrow>
            {p.description.trim() ? (
              <Markdown text={p.description} className="mt-4" />
            ) : (
              <p className="mt-4 text-sm text-meta">No description yet.</p>
            )}
            {p.builtWith.length > 0 && (
              <>
                <h3 className="mt-8 text-sm font-medium text-foreground">Built with</h3>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {p.builtWith.map((t) => (
                    <span
                      key={t}
                      className="rounded-full bg-surface-2 px-3 py-1 text-xs text-foreground"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              </>
            )}
          </section>
          <Comments project={p} comments={comments} />
        </div>

        <aside className="space-y-4">
          <section className={cn(card, "p-5")}>
            <h3 className="text-sm font-medium text-foreground">Try it out</h3>
            <ul className="mt-3 space-y-2 text-sm">
              {[
                [p.appUrl, Globe, "Live app"],
                [p.repoUrl, Code2, "Source code"],
                [p.videoUrl, PlayCircle, "Demo video"],
                [p.projectX ? `https://x.com/${p.projectX}` : "", AtSign, `@${p.projectX} on X`],
              ]
                .filter(([u]) => u)
                .map(([u, Icon, label]) => {
                  const I = Icon as typeof Globe;
                  return (
                    <li key={label as string}>
                      <a
                        href={u as string}
                        target="_blank"
                        rel="noopener noreferrer nofollow ugc"
                        className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-foreground hover:bg-surface-2"
                      >
                        <I className="h-4 w-4 text-meta" />
                        <span className="flex-1">{label as string}</span>
                        <ArrowUpRight className="h-3.5 w-3.5 text-meta" />
                      </a>
                    </li>
                  );
                })}
              {!p.appUrl && !p.repoUrl && !p.videoUrl && !p.projectX && (
                <li className="text-meta">No links yet.</li>
              )}
            </ul>
            {explorer && (
              <div className="mt-4 border-t border-border pt-4 text-sm">
                <div className="text-xs text-meta">
                  {p.chainId === 1990 ? "QIE Mainnet" : "QIE Testnet"} contract
                </div>
                <a
                  href={`${explorer.replace(/\/$/, "")}/address/${p.contract}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex items-center gap-1 font-mono text-sm text-primary hover:underline"
                >
                  {truncateAddress(p.contract)} <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
              </div>
            )}
          </section>

          <ContactCard p={p} />
          <TeamCard p={p} busy={busy} act={act} />
          {team && p.feedback.trim() && (
            <section className={cn(card, "p-5")}>
              <h3 className="text-sm font-medium text-foreground">Your feedback</h3>
              <p className="mt-1 text-xs text-meta">
                Only your team and the organisers of hackathons you enter see this.
              </p>
              <p className="mt-3 whitespace-pre-wrap break-words text-sm text-foreground">
                {p.feedback}
              </p>
            </section>
          )}

          <section className={cn(card, "p-5")}>
            <h3 className="text-sm font-medium text-foreground">Hackathons</h3>
            {entries.length === 0 ? (
              <p className="mt-2 text-sm text-meta">Not entered in a hackathon yet.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {entries.map((e) => (
                  <li key={e.eventId}>
                    <div className="flex items-center justify-between gap-2">
                      <Link
                        to="/hackathons/$id"
                        params={{ id: e.eventId }}
                        className="text-sm font-medium text-foreground hover:text-primary"
                      >
                        {e.eventTitle}
                      </Link>
                      {e.status && <StatusPill status={e.status} />}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {e.phase && <PhaseChip phase={e.phase as Phase} />}
                      {e.prize && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                          <Trophy className="h-3 w-3" /> {e.prize}
                        </span>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {owner && (
            <section className="flex flex-wrap gap-2 px-1">
              {p.published && (
                <button
                  disabled={busy}
                  onClick={() => act({ action: "publish", published: false }, "Back to draft")}
                  className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                >
                  <EyeOff className="h-3.5 w-3.5" /> Unpublish
                </button>
              )}
              <button
                disabled={busy}
                onClick={() => {
                  if (
                    confirm(
                      "Delete this project? Hackathon entries made from it stay with those hackathons.",
                    )
                  )
                    void act({ action: "delete" }, "Project deleted");
                }}
                className="ml-auto inline-flex items-center gap-1.5 text-xs text-danger hover:underline"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete project
              </button>
            </section>
          )}
        </aside>
      </div>

      {submitOpen && <SubmitDialog project={p} onClose={() => setSubmitOpen(false)} />}
    </div>
  );
}

function TeamCard({
  p,
  busy,
  act,
}: {
  p: ProjectView;
  busy: boolean;
  act: (body: Record<string, unknown>, done: string) => Promise<void>;
}) {
  const owner = p.role === "owner";
  const [editing, setEditing] = useState(false);
  const [people, setPeople] = useState("");
  const pending = p.invited.filter((m) => !p.members.includes(m));
  return (
    <section className={cn(card, "p-5")}>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium text-foreground">Team</h3>
        {owner && !editing && (
          <button
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            <UserPlus className="h-3.5 w-3.5" /> Invite
          </button>
        )}
      </div>
      <ul className="mt-3 space-y-2 text-sm">
        <li className="flex items-center justify-between gap-2">
          <Person address={p.owner} className="text-foreground" />
          <span className="text-xs text-meta">Owner</span>
        </li>
        {p.members.map((m) => (
          <li key={m} className="flex items-center justify-between gap-2">
            <Person address={m} className="text-foreground" />
            {owner ? (
              <button
                disabled={busy}
                onClick={() =>
                  act(
                    { action: "invite", people: p.invited.filter((x) => x !== m) },
                    "Teammate removed",
                  )
                }
                aria-label="Remove from team"
                className="rounded-full p-1 text-meta hover:bg-surface-2 hover:text-danger"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : (
              <span className="text-xs text-meta">Member</span>
            )}
          </li>
        ))}
        {p.role !== "viewer" &&
          pending.map((m) => (
            <li key={m} className="flex items-center justify-between gap-2 text-meta">
              <Person address={m} />
              <span className="text-xs">Invited</span>
            </li>
          ))}
      </ul>
      {p.role === "member" && (
        <button
          disabled={busy}
          onClick={() => act({ action: "leave" }, "You left the team")}
          className="mt-4 text-xs text-muted-foreground hover:text-danger"
        >
          Leave this team
        </button>
      )}
      {editing && (
        <div className="mt-4 space-y-2 border-t border-border pt-4">
          <label className="block text-xs text-muted-foreground" htmlFor="invite-people">
            Emails of teammates to invite, one per line. They need a DevStation Hackathons account
            and accept from this page.
          </label>
          <textarea
            id="invite-people"
            className={cn(inputCls, "min-h-[80px]")}
            value={people}
            onChange={(e) => setPeople(e.target.value)}
            placeholder="teammate@example.com"
          />
          <div className="flex gap-2">
            <button
              disabled={busy}
              onClick={async () => {
                const add = people
                  .split(/[\s,]+/)
                  .map((x) => x.trim())
                  .filter(Boolean);
                await act({ action: "invite", people: [...p.invited, ...add] }, "Invitations sent");
                setPeople("");
                setEditing(false);
              }}
              className={cn(pill.primary, "px-4 py-2")}
            >
              Invite
            </button>
            <button onClick={() => setEditing(false)} className={cn(pill.light, "px-4 py-2")}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Choosing an open hackathon to enter the project in, or adding it to a
 *  featured hackathon's builds (that event takes entries on its own site).
 *  Hosted hackathons take entries from registered builders only (model.ts):
 *  the list holds the open ones you are registered for, and those whose
 *  registration is still open, which this registers you for first. */
function SubmitDialog({ project, onClose }: { project: ProjectView; onClose: () => void }) {
  const projectId = project.id;
  const list = useHackathons();
  const me = useMe();
  const mine = useMyHackathons(!!me.data?.user);
  const registered = new Set(
    (mine.data?.events ?? []).filter((e) => e.registered).map((e) => e.id),
  );
  const allOpen = (list.data?.events ?? []).filter((e) => e.phase === "open");
  const open = allOpen.filter((e) => registered.has(e.id) || e.registrationOpen);
  const closedToMe = allOpen.length - open.length;
  // Featured events take builds until their deadline; one this project is
  // already in stays listed so it can be removed at any time.
  // Upcoming ones are listed too, saying when they open.
  const featured = FEATURED_HACKATHONS.filter(
    (h) =>
      takesBuilds(h, Date.now()) ||
      featuredPhase(h, Date.now()) === "upcoming" ||
      project.submissions.some((x) => x.eventId === h.id),
  );
  const loading = list.isLoading || mine.isLoading;
  return (
    <DialogPanel
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 backdrop-blur-sm sm:items-center"
      label="Submit to a hackathon"
      onClose={onClose}
      onClick={onClose}
    >
      <div className={cn(card, "w-full max-w-lg p-6")} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-medium text-foreground">Submit to a hackathon</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-full p-1.5 text-meta hover:bg-surface-2"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          The entry form opens with your project filled in. Review it against the hackathon's rules,
          then submit. Hackathons on DevStation take entries from registered builders only.
        </p>
        <div className="mt-5 max-h-[50vh] space-y-2 overflow-y-auto">
          {featured.map((h) => (
            <FeaturedOption key={h.id} h={h} project={project} />
          ))}
          {loading ? (
            <Loading />
          ) : open.length === 0 ? (
            featured.length === 0 && (
              <p className="rounded-xl bg-surface-2 p-4 text-sm text-muted-foreground">
                No hackathon on DevStation is taking submissions from you right now.{" "}
                <Link to="/hackathons" className="font-medium text-primary hover:underline">
                  See what's coming up
                </Link>
                .
              </p>
            )
          ) : (
            open.map((e) =>
              registered.has(e.id) ? (
                <Link
                  key={e.id}
                  to="/hackathons/$id/submit"
                  params={{ id: e.id }}
                  search={{ project: projectId }}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3 hover:border-primary/50 hover:bg-surface-2/50"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-foreground">
                      {e.title}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      by {e.host} · You're registered
                    </span>
                  </span>
                  <ArrowUpRight className="h-4 w-4 shrink-0 text-meta" />
                </Link>
              ) : (
                <RegisterFirstOption key={e.id} event={e} projectId={projectId} />
              ),
            )
          )}
          {!loading && closedToMe > 0 && (
            <p className="px-1 pt-1 text-xs text-meta">
              {closedToMe} more {closedToMe === 1 ? "hackathon is" : "hackathons are"} open, but
              registration has closed and you did not register in time.
            </p>
          )}
        </div>
      </div>
    </DialogPanel>
  );
}

/** An open hackathon you have not registered for, whose registration is
 *  still open: register (solo; change the team on the event page), then
 *  open the entry form. */
function RegisterFirstOption({ event: e, projectId }: { event: ListItem; projectId: string }) {
  const navigate = useNavigate();
  const refresh = useRefreshHackathon();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const register = async () => {
    setBusy(true);
    try {
      await hackathonAction({ action: "register", id: e.id });
      toast.success(`You're registered for ${e.title}`);
      refresh(e.id);
      void qc.invalidateQueries({ queryKey: ["my-hackathons"] });
      void navigate({
        to: "/hackathons/$id/submit",
        params: { id: e.id },
        search: { project: projectId },
      });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const closes = e.registrationEndsAt ?? e.deadline;
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3">
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-foreground">{e.title}</span>
        <span className="text-xs text-muted-foreground" title={when(closes)}>
          by {e.host} · Register first, registration closes {relative(closes)}
        </span>
      </span>
      <button
        disabled={busy}
        onClick={register}
        className={cn(pill.primary, "shrink-0 px-4 py-2 disabled:opacity-60")}
      >
        Register and submit
      </button>
    </div>
  );
}

function FeaturedOption({ h, project }: { h: FeaturedHackathon; project: ProjectView }) {
  const refresh = useRefreshProjects();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const needsId = needsPayoutId(h);
  const builds = useFeaturedBuilds(h.id);
  const mine = builds.data?.mine.find((b) => b.projectId === project.id);
  const [payoutId, setPayoutId] = useState("");
  const [editing, setEditing] = useState(false);
  const added = project.submissions.some((x) => x.eventId === h.id);
  const closed = !takesBuilds(h, Date.now());
  const deadline = h.dates.submissionDeadline
    ? new Date(h.dates.submissionDeadline).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;
  const change = async (action: "attach" | "detach" | "payout-id") => {
    setBusy(true);
    try {
      const saved = await featuredBuildsAction({
        action,
        id: h.id,
        projectId: project.id,
        ...(action !== "detach" && needsId ? { payoutQieId: payoutId.trim() } : {}),
      });
      qc.setQueryData(["featured-builds", h.id], saved);
      refresh(project.id);
      setEditing(false);
      toast.success(
        action === "attach"
          ? `Added to ${h.title} builds`
          : action === "payout-id"
            ? "Payout QIE ID saved"
            : "Removed",
      );
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const where =
    h.entry === "devstation"
      ? `Prizes are ${h.organiser.name}'s and paid by them.`
      : `Prize entries are made on ${h.organiser.name}'s site.`;
  const showIdField = needsId && !closed && project.published && (!added || editing);
  return (
    <div className="rounded-xl border border-border px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block text-sm font-medium text-foreground">
            {added ? `In ${h.title} builds` : `Add to ${h.title} builds`}
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {closed
              ? featuredPhase(h, Date.now()) === "upcoming"
                ? `Builds can be added from ${new Date(h.dates.registrationOpens).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}.`
                : `Submissions closed${deadline ? ` on ${deadline}` : ""}, so builds can no longer be added. You can still remove it.`
              : !project.published && !added
                ? "Publish the project first."
                : `Builds can be added${deadline ? ` until ${deadline}` : ""} and removed at any time. ${where}`}
          </span>
        </span>
        {added ? (
          <button
            disabled={busy}
            onClick={() => change("detach")}
            className={cn(pill.light, "shrink-0 px-4 py-2")}
          >
            Remove
          </button>
        ) : (
          <button
            disabled={busy || !project.published || closed || (needsId && !payoutId.trim())}
            onClick={() => change("attach")}
            className={cn(pill.primary, "shrink-0 px-4 py-2 disabled:opacity-50")}
          >
            <Plus className="h-4 w-4" /> Add
          </button>
        )}
      </div>
      {needsId && added && mine?.payout && !editing && (
        <p className="mt-2 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          Prizes go to <span className="font-medium text-foreground">{mine.payout.qieId}</span>, KYC
          checked with QIE on {new Date(mine.payout.verifiedAt).toLocaleDateString()}.
          {mine.status !== "winner" && (
            <button
              type="button"
              onClick={() => {
                setPayoutId(mine.payout?.qieId ?? "");
                setEditing(true);
              }}
              className="font-medium text-foreground underline"
            >
              Change
            </button>
          )}
        </p>
      )}
      {needsId && added && builds.data && !mine?.payout && !editing && !closed && (
        <p className="mt-2 text-xs text-warning">
          No payout QIE ID yet: this build cannot win until it has one.{" "}
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="font-medium text-foreground underline"
          >
            Add it
          </button>
        </p>
      )}
      {showIdField && (
        <div className="mt-3">
          <label className="block text-xs font-medium text-foreground" htmlFor={`payout-${h.id}`}>
            Payout QIE ID
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id={`payout-${h.id}`}
              value={payoutId}
              onChange={(e) => setPayoutId(e.target.value)}
              placeholder="yourname.qie"
              autoComplete="off"
              spellCheck={false}
              className={cn(inputCls, "flex-1")}
            />
            {added && (
              <button
                type="button"
                disabled={busy || !payoutId.trim()}
                onClick={() => change("payout-id")}
                className={cn(pill.primary, "shrink-0 px-4 py-2 disabled:opacity-50")}
              >
                Save
              </button>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {h.prizePool.currency} prizes are paid by {h.organiser.name} only to a QIE ID whose
            owner completed KYC with QIE (id.qie.digital). A wallet address is not accepted.
            DevStation checks it with QIE now and again before a build can win.
          </p>
        </div>
      )}
    </div>
  );
}

/** How to reach the builder: name and handles, each linking only to the
 *  network's own site. */
function ContactCard({ p }: { p: ProjectView }) {
  const c = p.contact;
  const rows = [
    c.telegram && {
      label: "Telegram",
      value: `@${c.telegram}`,
      href: `https://t.me/${c.telegram}`,
      Icon: TelegramIcon,
    },
    c.x && { label: "X", value: `@${c.x}`, href: `https://x.com/${c.x}`, Icon: AtSign },
    c.discord && { label: "Discord", value: c.discord, href: "", Icon: MessageCircle },
  ].filter(Boolean) as Array<{ label: string; value: string; href: string; Icon: typeof AtSign }>;
  if (!c.name && rows.length === 0) return null;
  return (
    <section className={cn(card, "p-5")}>
      <h3 className="text-sm font-medium text-foreground">Builder</h3>
      {c.name && <div className="mt-2 text-[15.5px] font-medium text-foreground">{c.name}</div>}
      {rows.length > 0 && (
        <ul className="mt-3 space-y-1.5 text-sm">
          {rows.map((r) => (
            <li key={r.label} className="flex items-center gap-2.5">
              <r.Icon className="h-4 w-4 shrink-0 text-meta" />
              <span className="w-16 shrink-0 text-xs text-meta">{r.label}</span>
              {r.href ? (
                <a
                  href={r.href}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="truncate text-primary hover:underline"
                >
                  {r.value}
                </a>
              ) : (
                <span className="truncate text-foreground">{r.value}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
