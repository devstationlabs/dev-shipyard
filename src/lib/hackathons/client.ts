// The hackathon API from the browser. Reads are plain fetches (the session
// cookie, if any, tells the server who is looking); changes go through
// fetch with the account's session cookie (see routes/api.auth.ts).
// says there is no session yet.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { EventView, ListItem } from "./model";
import type { EntryProof } from "./proof.server";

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

export function useEntryProof(eventId: string, submissionId: string, basis: string) {
  return useQuery({
    queryKey: ["hackathon-proof", eventId, submissionId, basis],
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
}

/** Projects anyone may see (events in judging or ended), optionally by one
 *  person (account id). */
export function useProjects(by?: string) {
  return useQuery({
    queryKey: ["hackathon-projects", by ?? ""],
    queryFn: async (): Promise<PublicProject[]> => {
      const q = by ? `?projects=1&by=${encodeURIComponent(by)}` : "?projects=1";
      const res = await fetch(`/api/hackathons${q}`);
      if (!res.ok) return [];
      return ((await res.json()) as { projects?: PublicProject[] }).projects ?? [];
    },
    staleTime: 60_000,
  });
}
