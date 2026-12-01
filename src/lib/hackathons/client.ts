// The hackathon API from the browser. Reads are plain fetches (the session
// cookie, if any, tells the server who is looking); changes go through
// fetchWithGrant, which asks for the one-time signature only when the server
// says there is no session yet.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchWithGrant } from "@/lib/agent-access/grant";
import type { EventSummary, EventView } from "./model";

export interface ListAnswer {
  events: EventSummary[];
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
  const res = await fetchWithGrant("/api/hackathons", {
    method: "POST",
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
        ? "Connect your wallet and sign once to continue. It costs no gas."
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
