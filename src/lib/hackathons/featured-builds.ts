// Builds for a featured hackathon (featured.ts): the organiser runs the event
// on its own site, so DevStation keeps no entries for it. Builders can still
// add a published DevStation project to the event's Builds section. The
// builds stay private (each builder sees their own) until a DevStation admin
// (HACKATHON_ORGANISERS) makes them public. Each build is SUBMITTED when
// added; the admins shortlist it or mark it a winner.
//
// Pure rules and shapes; featured-builds.server.ts stores them.

import { featuredPhase, type FeaturedHackathon } from "./featured";
import { RuleError, pid, type BuildStatus } from "./model";
import { maySubmit, type Project } from "./projects";

/** The most builds one featured event keeps. */
export const FEATURED_BUILDS_MAX = 2000;

/** Where a build's prize is paid, for an event that pays only a KYC-verified
 *  QIE ID (featured.ts `payoutTo`). Checked with QIE when given, and again
 *  before the build is marked a winner (lib/qie/kyc.ts). */
export interface BuildPayout {
  /** "label.qie" */
  qieId: string;
  /** The wallet it resolved to on QIE Mainnet when checked. */
  address: string;
  /** When QIE last reported it KYC-verified. */
  verifiedAt: number;
  /** Who gave it. */
  by: string;
}

export interface FeaturedBuildLink {
  projectId: string;
  /** Who added it (owner or teammate). */
  by: string;
  at: number;
  /** Set by the admins; missing means SUBMITTED. */
  status?: Exclude<BuildStatus, "submitted">;
  payout?: BuildPayout;
}

export interface FeaturedBuildSettings {
  buildsPublic: boolean;
  /** Who last changed it, and when. */
  by?: string;
  at?: number;
}

/** A build as a card shows it (the same shape as a hackathon entry card). */
export interface FeaturedBuild {
  id: string;
  eventId: string;
  eventTitle: string;
  title: string;
  tagline: string;
  track: string;
  team: string;
  people: string[];
  appUrl: string;
  repoUrl: string;
  videoUrl: string;
  chainId: number;
  contract: string;
  submittedAt: number;
  winner: string | null;
  projectId: string;
  builtWith: string[];
  status: BuildStatus;
  /** The project's first screenshot, "" when it has none. */
  image: string;
  /** Where the prize is paid: shown only to admins and the build's team. */
  payout?: Omit<BuildPayout, "by">;
}

/** Whether adding a build to `h` needs a KYC-verified QIE ID for the prize. */
export const needsPayoutId = (h: Pick<FeaturedHackathon, "payoutTo">) =>
  h.payoutTo === "kyc-qie-id";

/** The id a featured event's build is recorded under on the project. */
export const featuredSubmissionId = (eventId: string) => `featured-${eventId}`;

/** Whether builds can be added now: only while submissions are open, up to
 *  the organiser's deadline. Nobody (admins included) adds one after it;
 *  removing a build is allowed at any time (checkDetach). */
export function takesBuilds(h: FeaturedHackathon, now: number): boolean {
  return featuredPhase(h, now) === "open";
}

/** Refuse adding `p` to `h` unless `by` is on its team, it is published and
 *  the event takes builds. */
export function checkAttach(h: FeaturedHackathon, p: Project, by: string, now: number): void {
  maySubmit(p, by);
  if (!p.published) throw new RuleError(409, "Publish the project before adding it.");
  if (!takesBuilds(h, now))
    throw new RuleError(
      409,
      featuredPhase(h, now) === "upcoming"
        ? `${h.title} is not taking builds yet.`
        : `${h.title} has closed for submissions, so builds can no longer be added.`,
    );
}

/** Refuse removing `p` unless `by` is on its team. Allowed at any time. */
export function checkDetach(p: Project, by: string): void {
  if (!onTeam(p, by)) throw new RuleError(403, "You can only remove projects you are on.");
}

/** Whether `viewer` is on the project's team. */
export function onTeam(p: Pick<Project, "owner" | "members">, viewer: string | null): boolean {
  return !!viewer && (p.owner === pid(viewer) || p.members.includes(pid(viewer)));
}

/** A project as a build card, or null when it must not show (a draft). */
export function buildOf(
  h: FeaturedHackathon,
  p: Project,
  link: FeaturedBuildLink,
): FeaturedBuild | null {
  if (!p.published) return null;
  return {
    id: p.id,
    eventId: h.id,
    eventTitle: h.title,
    title: p.title,
    tagline: p.tagline,
    track: "",
    team: "",
    people: [p.owner, ...p.members],
    appUrl: p.appUrl,
    repoUrl: p.repoUrl,
    videoUrl: p.videoUrl,
    chainId: p.chainId,
    contract: p.contract,
    submittedAt: link.at,
    winner: null,
    projectId: p.id,
    builtWith: p.builtWith,
    status: link.status ?? "submitted",
    image: p.images[0] ?? "",
    ...(link.payout
      ? {
          payout: {
            qieId: link.payout.qieId,
            address: link.payout.address,
            verifiedAt: link.payout.verifiedAt,
          },
        }
      : {}),
  };
}

/** What `viewer` sees of a featured event's builds:
 *   - public: shortlisted builds and winners (a build only submitted is
 *     never shown to the public)
 *   - private: admins see every build; everyone else sees only the builds of
 *     projects they are on (`mine`), marked private */
export function viewBuilds(
  all: Array<{ build: FeaturedBuild; project: Project }>,
  settings: FeaturedBuildSettings,
  viewer: string | null,
  admin: boolean,
) {
  const buildsPublic = settings.buildsPublic === true;
  const sorted = [...all].sort((a, b) => b.build.submittedAt - a.build.submittedAt);
  // Where a prize is paid is for the admins and the build's own team only.
  const bare = (b: FeaturedBuild): FeaturedBuild => {
    if (!b.payout) return b;
    const { payout: _payout, ...rest } = b;
    return rest;
  };
  return {
    buildsPublic,
    admin,
    // How many builds there are is for admins only: while builds are private
    // the public learns nothing about them, not even a count.
    count: admin ? sorted.length : null,
    builds: admin
      ? sorted.map((x) => x.build)
      : buildsPublic
        ? sorted.filter((x) => x.build.status !== "submitted").map((x) => bare(x.build))
        : [],
    mine: sorted.filter((x) => onTeam(x.project, viewer)).map((x) => x.build),
  };
}
export type FeaturedBuildsView = ReturnType<typeof viewBuilds>;
