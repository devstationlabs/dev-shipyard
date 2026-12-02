// The hackathon API from the browser. Reads are plain fetches (the session
// cookie, if any, tells the server who is looking); changes go through
// fetch with the account's session cookie (see routes/api.auth.ts).
// says there is no session yet.

import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BuildStatus, EventView, ListItem } from "./model";
import type { EntryProof } from "./proof.server";
import type { ProjectComment, ProjectSummary, ProjectView } from "./projects";
import type { FeaturedBuildsView } from "./featured-builds";
import type { TeamView } from "./teams";
import { NOTES_KEY } from "./notifications-client";

export interface ListAnswer {
  events: ListItem[];
  canCreate: boolean;
  viewer: string | null;
}

export function useHackathons() {
  return useQuery({
    queryKey: ["hackathons"],
    staleTime: 30_000,
    queryFn: async (): Promise<ListAnswer> => {
      const res = await fetch("/api/hackathons");
      const body = (await res.json().catch(() => null)) as
        | (ListAnswer & { message?: string })
        | null;
      if (!res.ok || !body) throw new Error(body?.message ?? "Could not load hackathons.");
      return body;
    },
  });
}

export function useHackathon(id: string) {
  return useQuery({
    queryKey: ["hackathon", id],
    // The edit page mounts with no id when creating: nothing to load.
    enabled: !!id,
    staleTime: 15_000,
    queryFn: async (): Promise<{ event: EventView; canCreate: boolean; viewer: string | null }> => {
      const res = await fetch(`/api/hackathons?id=${encodeURIComponent(id)}`);
      const body = (await res.json().catch(() => null)) as {
        event?: EventView;
        canCreate?: boolean;
        viewer?: string | null;
        message?: string;
      } | null;
      if (!res.ok || !body?.event) throw new Error(body?.message ?? "Could not load this event.");
      return { event: body.event, canCreate: !!body.canCreate, viewer: body.viewer ?? null };
    },
  });
}

/** Send a change. Resolves with the updated event, or rejects with the
 *  server's explanation. */
export async function hackathonAction(body: Record<string, unknown>): Promise<EventView> {
  const res = await fetch("/api/hackathons", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const answer = (await res.json().catch(() => null)) as {
    event?: EventView;
    message?: string;
  } | null;
  if (!res.ok || !answer?.event) {
    throw new Error(
      res.status === 401
        ? "Sign in to DevStation Hackathons to continue."
        : (answer?.message ?? "Could not save that. Try again."),
    );
  }
  return answer.event;
}

export function useRefreshHackathon() {
  const qc = useQueryClient();
  return (id?: string) => {
    void qc.invalidateQueries({ queryKey: ["hackathons"] });
    if (id) void qc.invalidateQueries({ queryKey: ["hackathon", id] });
    void qc.invalidateQueries({ queryKey: NOTES_KEY });
  };
}

// Judges' on-chain checks, one entry per request, a few at a time: each is
// several explorer and RPC reads on the server.
const PROOF_CONCURRENCY = 3;
let running = 0;
const waiting: Array<() => void> = [];

async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= PROOF_CONCURRENCY) await new Promise<void>((r) => waiting.push(r));
  running++;
  try {
    return await work();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

export function useEntryProof(
  eventId: string,
  submissionId: string,
  basis: string,
  /** False for an entry without a contract: there is nothing to check. */
  enabled = true,
) {
  return useQuery({
    queryKey: ["hackathon-proof", eventId, submissionId, basis],
    enabled,
    staleTime: 5 * 60_000,
    // A failed check is asked again on the next visit, not remembered.
    retry: false,
    queryFn: () =>
      slot(async (): Promise<EntryProof | null> => {
        const res = await fetch(
          `/api/hackathons?id=${encodeURIComponent(eventId)}&proof=${encodeURIComponent(submissionId)}`,
        );
        const body = (await res.json().catch(() => null)) as { proof?: EntryProof } | null;
        return body?.proof ?? null;
      }),
  });
}

export interface PublicProject {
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
  /** Where the build stands, where shown. */
  status?: BuildStatus;
  /** The project's first screenshot, "" or absent when it has none. */
  image?: string;
}

/** Projects anyone may see (events in judging or ended), optionally by one
 *  person (account id). */
export function useProjects(by?: string) {
  return useQuery({
    queryKey: ["hackathon-projects", by ?? ""],
    queryFn: async (): Promise<PublicProject[]> => {
      const q = by ? `?projects=1&by=${encodeURIComponent(by)}` : "?projects=1";
      // A failed load is an error (the page says so), never an empty list.
      return (await getJson<{ projects?: PublicProject[] }>(`/api/hackathons${q}`)).projects ?? [];
    },
    staleTime: 60_000,
  });
}

// --- projects (api/projects) ------------------------------------------------------

export type { ProjectComment, ProjectSummary, ProjectView } from "./projects";
export interface ProjectEntry {
  eventId: string;
  eventTitle: string;
  submissionId: string;
  at: number;
  phase: string | null;
  prize: string | null;
  /** Where the build stands; for the project's team only. */
  status: BuildStatus | null;
}

/** A read that failed, with the HTTP status (0: no answer at all), so a page
 *  can tell "there is no such thing" (404) from "could not load it". */
export class LoadError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export const isNotFound = (err: unknown) => err instanceof LoadError && err.status === 404;

export async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { credentials: "same-origin" }).catch(() => null);
  if (!res) throw new LoadError("Could not reach DevStation.", 0);
  const body = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok || !body) throw new LoadError(body?.message ?? "Could not load that.", res.status);
  return body;
}

/** One person's published projects. */
export function useGallery(by: string) {
  return useQuery({
    queryKey: ["project-gallery", by],
    staleTime: 30_000,
    queryFn: async () =>
      (await getJson<{ projects: ProjectSummary[] }>(`/api/projects?by=${encodeURIComponent(by)}`))
        .projects,
  });
}

export type GallerySort = "popular" | "newest" | "winners";

/** The gallery of published projects, a page at a time (fetchNextPage loads
 *  more), searched and sorted on the server. */
export function useGalleryPages(sort: GallerySort, q: string) {
  return useInfiniteQuery({
    queryKey: ["project-gallery", "pages", sort, q],
    staleTime: 30_000,
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ sort });
      if (q) params.set("q", q);
      if (pageParam) params.set("cursor", pageParam);
      return getJson<{ projects: ProjectSummary[]; nextCursor: string | null }>(
        `/api/projects?${params}`,
      );
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useProject(id: string) {
  return useQuery({
    queryKey: ["project", id],
    enabled: !!id,
    staleTime: 15_000,
    // Not found stays not found; anything else is worth another try.
    retry: (failures, err) => !isNotFound(err) && failures < 2,
    queryFn: () =>
      getJson<{ project: ProjectView; entries: ProjectEntry[]; comments: ProjectComment[] }>(
        `/api/projects?id=${encodeURIComponent(id)}`,
      ),
  });
}

export function useMyProjects(enabled = true) {
  return useQuery({
    queryKey: ["my-projects"],
    enabled,
    staleTime: 10_000,
    queryFn: () =>
      getJson<{
        projects: Array<ProjectView & { statuses: Record<string, BuildStatus> }>;
        invites: Array<ProjectSummary & { published: boolean }>;
      }>("/api/projects?mine=1"),
  });
}

export function useMyHackathons(enabled = true) {
  return useQuery({
    queryKey: ["my-hackathons"],
    enabled,
    staleTime: 10_000,
    queryFn: () =>
      getJson<{
        events: Array<
          ListItem & { organiser: boolean; registered: boolean; myStatus: BuildStatus | null }
        >;
        /** More than the newest MINE_MAX: the rest are left out. */
        more?: boolean;
      }>("/api/hackathons?mine=1"),
  });
}

/** Send a change to a project. Resolves with the project as you now see it
 *  (null once deleted). */
export async function projectAction(body: Record<string, unknown>): Promise<ProjectView | null> {
  const res = await fetch("/api/projects", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const answer = (await res.json().catch(() => null)) as {
    project?: ProjectView | null;
    message?: string;
  } | null;
  if (!res.ok || !answer) {
    throw new Error(
      res.status === 401
        ? "Sign in to DevStation Hackathons to continue."
        : (answer?.message ?? "Could not save that. Try again."),
    );
  }
  return answer.project ?? null;
}

export function useRefreshProjects() {
  const qc = useQueryClient();
  return (id?: string) => {
    void qc.invalidateQueries({ queryKey: ["my-projects"] });
    void qc.invalidateQueries({ queryKey: ["project-gallery"] });
    if (id) void qc.invalidateQueries({ queryKey: ["project", id] });
    void qc.invalidateQueries({ queryKey: NOTES_KEY });
  };
}

/** Post or remove a comment; resolves with the project's comments now. */
export async function commentAction(body: Record<string, unknown>): Promise<ProjectComment[]> {
  const res = await fetch("/api/projects", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const answer = (await res.json().catch(() => null)) as {
    comments?: ProjectComment[];
    message?: string;
  } | null;
  if (!res.ok || !answer?.comments) {
    throw new Error(
      res.status === 401
        ? "Sign in to DevStation Hackathons to comment."
        : (answer?.message ?? "Could not post that. Try again."),
    );
  }
  return answer.comments;
}

/** Upload a screenshot; resolves with the address to use as an image. */
export async function uploadProjectImage(file: File, projectId?: string): Promise<string> {
  const form = new FormData();
  form.set("file", file);
  if (projectId) form.set("project", projectId);
  const res = await fetch("/api/project-images", {
    method: "POST",
    credentials: "same-origin",
    body: form,
  });
  const answer = (await res.json().catch(() => null)) as { url?: string; message?: string } | null;
  if (!res.ok || !answer?.url) throw new Error(answer?.message ?? "Could not upload that image.");
  return answer.url;
}

export interface MyUpload {
  id: string;
  url: string;
  at: number;
  size: number;
  project: string;
}

/** The images you uploaded, newest first, a page at a time, with how much of
 *  the account's quota they use. */
export function useMyUploads() {
  return useInfiniteQuery({
    queryKey: ["my-uploads"],
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      getJson<{
        uploads: MyUpload[];
        nextCursor: string | null;
        count: number;
        bytes: number;
        max: { count: number; bytes: number };
      }>(`/api/project-images?mine=1${pageParam ? `&cursor=${pageParam}` : ""}`),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

/** Delete an uploaded image (its uploader or the project's team). */
export async function deleteProjectImage(url: string): Promise<void> {
  const id = /[?&]id=(img-[a-z0-9]{16,40})$/.exec(url)?.[1];
  if (!id) return;
  const res = await fetch("/api/project-images", {
    method: "DELETE",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id }),
  });
  if (!res.ok) {
    const answer = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(answer?.message ?? "Could not delete that image.");
  }
}

// --- builds for a featured hackathon (api/featured-builds) ----------------------------

export type { FeaturedBuild, FeaturedBuildsView } from "./featured-builds";

export function useFeaturedBuilds(eventId: string, enabled = true) {
  return useQuery({
    queryKey: ["featured-builds", eventId],
    enabled,
    staleTime: 15_000,
    queryFn: () =>
      getJson<FeaturedBuildsView>(`/api/featured-builds?id=${encodeURIComponent(eventId)}`),
  });
}

/** Add or remove a build, or (admins) show or hide them. Resolves with the
 *  builds as you now see them. */
export async function featuredBuildsAction(
  body: Record<string, unknown>,
): Promise<FeaturedBuildsView> {
  const res = await fetch("/api/featured-builds", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const answer = (await res.json().catch(() => null)) as
    | (FeaturedBuildsView & { message?: string })
    | null;
  if (!res.ok || !answer) {
    throw new Error(
      res.status === 401
        ? "Sign in to DevStation Hackathons to continue."
        : (answer?.message ?? "Could not save that. Try again."),
    );
  }
  return answer;
}

// --- standing teams (api/teams) -------------------------------------------------------

export type { TeamView } from "./teams";

export function useMyTeams(enabled = true) {
  return useQuery({
    queryKey: ["my-teams"],
    enabled,
    staleTime: 10_000,
    queryFn: () => getJson<{ teams: TeamView[]; invites: TeamView[] }>("/api/teams?mine=1"),
  });
}

export function useTeam(id: string) {
  return useQuery({
    queryKey: ["team", id],
    enabled: !!id,
    staleTime: 10_000,
    queryFn: async () =>
      (await getJson<{ team: TeamView }>(`/api/teams?id=${encodeURIComponent(id)}`)).team,
  });
}

/** Send a change to a team. Resolves with the team as you now see it (null
 *  once deleted). */
export async function teamAction(body: Record<string, unknown>): Promise<TeamView | null> {
  const res = await fetch("/api/teams", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const answer = (await res.json().catch(() => null)) as {
    team?: TeamView | null;
    message?: string;
  } | null;
  if (!res.ok || !answer) {
    throw new Error(
      res.status === 401
        ? "Sign in to DevStation Hackathons to continue."
        : (answer?.message ?? "Could not save that. Try again."),
    );
  }
  return answer.team ?? null;
}

export function useRefreshTeams() {
  const qc = useQueryClient();
  return (id?: string) => {
    void qc.invalidateQueries({ queryKey: ["my-teams"] });
    if (id) void qc.invalidateQueries({ queryKey: ["team", id] });
    void qc.invalidateQueries({ queryKey: NOTES_KEY });
  };
}
