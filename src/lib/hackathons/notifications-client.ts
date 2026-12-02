// The bell's data in the browser (routes/api.notifications.ts): asked for
// gently, once a minute and when the window comes back into focus, and again
// after any change the person makes.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NoteView } from "./notifications";

export type { NoteKind, NoteLink, NoteView } from "./notifications";

export const NOTES_KEY = ["hackathon-notifications"] as const;
export const NOTES_POLL_MS = 60_000;

export interface NotesAnswer {
  items: NoteView[];
  unread: number;
}

async function readAnswer(res: Response): Promise<NotesAnswer> {
  const body = (await res.json().catch(() => null)) as (NotesAnswer & { message?: string }) | null;
  if (!res.ok || !body) throw new Error(body?.message ?? "Could not load your notifications.");
  return { items: body.items ?? [], unread: body.unread ?? 0 };
}

export function useNotifications(enabled: boolean) {
  return useQuery({
    queryKey: NOTES_KEY,
    enabled,
    staleTime: 20_000,
    refetchInterval: enabled ? NOTES_POLL_MS : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 1,
    queryFn: async () =>
      readAnswer(await fetch("/api/notifications", { credentials: "same-origin" })),
  });
}

/** Mark one notification (by id) or all of them as read. */
export function useMarkNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id?: string) =>
      readAnswer(
        await fetch("/api/notifications", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(id ? { action: "read", id } : { action: "read" }),
        }),
      ),
    // Show it read at once; the answer brings the server's list.
    onMutate: (id?: string) => {
      qc.setQueryData<NotesAnswer>(NOTES_KEY, (cur) => {
        if (!cur) return cur;
        const items = cur.items.map((n) => (!id || n.id === id ? { ...n, unread: false } : n));
        return { items, unread: items.filter((n) => n.unread).length };
      });
    },
    onSuccess: (answer) => qc.setQueryData(NOTES_KEY, answer),
    onError: () => void qc.invalidateQueries({ queryKey: NOTES_KEY }),
  });
}
