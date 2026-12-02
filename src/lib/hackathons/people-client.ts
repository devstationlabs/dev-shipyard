import { useQuery } from "@tanstack/react-query";
import type { PublicView } from "@/lib/users/model";

// Public profiles for lists of people (participants, teams, comments). Every
// <Person> on a page asks for its own profile; asking one at a time meant a
// request per person. Here the asks made in the same moment are gathered and
// sent as one GET /api/people (up to PEOPLE_MAX ids a request). The cache key
// is the one usePublicProfile (users/client.ts) uses, so a profile read
// either way is shared.

const MAX = 50;
const WAIT_MS = 10;

type Waiter = { resolve: (p: PublicView | null) => void; reject: (e: Error) => void };
let pending = new Map<string, Waiter[]>();
let timer: ReturnType<typeof setTimeout> | null = null;

async function send(batch: Map<string, Waiter[]>) {
  const ids = [...batch.keys()];
  for (let i = 0; i < ids.length; i += MAX) {
    const part = ids.slice(i, i + MAX);
    try {
      const res = await fetch(`/api/people?ids=${part.map(encodeURIComponent).join(",")}`);
      if (!res.ok) throw new Error("Could not load these people.");
      const { profiles } = (await res.json()) as { profiles: Record<string, PublicView | null> };
      for (const id of part)
        for (const w of batch.get(id) ?? [])
          w.resolve(profiles[id] === undefined ? null : profiles[id]);
    } catch (err) {
      for (const id of part) for (const w of batch.get(id) ?? []) w.reject(err as Error);
    }
  }
}

/** One person's public profile, fetched together with the others asked for
 *  at the same moment. Null: no such account. */
export function fetchPerson(id: string): Promise<PublicView | null> {
  return new Promise((resolve, reject) => {
    const list = pending.get(id) ?? [];
    list.push({ resolve, reject });
    pending.set(id, list);
    if (!timer)
      timer = setTimeout(() => {
        const batch = pending;
        pending = new Map();
        timer = null;
        void send(batch);
      }, WAIT_MS);
  });
}

/** usePublicProfile, batched: null for a deleted account, an error when the
 *  profiles could not be read just now. */
export function usePerson(id: string) {
  return useQuery({
    queryKey: ["hackathon-profile", id],
    enabled: !!id,
    queryFn: () => fetchPerson(id),
    staleTime: 60_000,
  });
}
