import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PublicView, SelfView } from "./model";

// The browser side of DevStation Hackathons accounts (see routes/api.auth.ts).
// The session lives in an HttpOnly cookie: nothing here ever sees it.

export const ME_KEY = ["hackathon-me"] as const;

export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async (): Promise<{ user: SelfView | null; mailReady: boolean }> => {
      const res = await fetch("/api/auth", { credentials: "same-origin" });
      if (!res.ok) return { user: null, mailReady: false };
      return res.json();
    },
    staleTime: 30_000,
  });
}

export function usePublicProfile(id: string) {
  return useQuery({
    queryKey: ["hackathon-profile", id],
    enabled: !!id,
    queryFn: async (): Promise<PublicView | null> => {
      const res = await fetch(`/api/auth?user=${encodeURIComponent(id)}`);
      if (!res.ok) return null;
      return ((await res.json()) as { profile: PublicView }).profile;
    },
  });
}

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** POST an action to /api/auth; throws AuthError with the server's words. */
export async function authAction<T = Record<string, unknown>>(
  action: string,
  body: Record<string, unknown> = {},
): Promise<T> {
  const res = await fetch("/api/auth", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, ...body }),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new AuthError(data.error ?? "Something went wrong. Try again.", res.status);
  return data;
}

export function useRefreshMe() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ME_KEY });
}

/** Initials for an avatar. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    (parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")
  ).toUpperCase();
}
