// Where events live: one document per event in the console's own store
// (Netlify Blobs in production, a folder elsewhere; records/doc-store.server),
// plus an index of their ids. Writes are compare-and-swap, so two people
// submitting at once cannot overwrite each other.

import { docStore, type DocStore } from "@/lib/records/doc-store.server";
import { EVENT_ID, RuleError, type HackEvent } from "./model";

const STORE = "hackathons";
const INDEX = "index";
const eventKey = (id: string) => `events/${id}`;

interface Index {
  ids: string[];
}

export async function hackathonStore(): Promise<DocStore | null> {
  return docStore(STORE);
}

export async function listEvents(store: DocStore): Promise<HackEvent[]> {
  const index = (await store.get<Index>(INDEX)) ?? { ids: [] };
  const events = await Promise.all(index.ids.map((id) => store.get<HackEvent>(eventKey(id))));
  return events.filter((e): e is HackEvent => !!e);
}

export async function readEvent(store: DocStore, id: string): Promise<HackEvent | null> {
  if (!EVENT_ID.test(id)) return null;
  return store.get<HackEvent>(eventKey(id));
}

/** Save a new event and add it to the index. */
export async function insertEvent(store: DocStore, event: HackEvent): Promise<HackEvent> {
  const saved = await store.update<HackEvent>(eventKey(event.id), (cur) => {
    if (cur) throw new Error("An event with that id already exists.");
    return event;
  });
  await store.update<Index>(INDEX, (cur) => ({
    ids: [...new Set([...(cur?.ids ?? []), event.id])],
  }));
  return saved;
}

/** Apply a change to an event; the change may throw to refuse it. Null when
 *  there is no such event. */
export async function changeEvent(
  store: DocStore,
  id: string,
  change: (current: HackEvent) => HackEvent,
): Promise<HackEvent | null> {
  if (!EVENT_ID.test(id)) return null;
  if (!(await store.get<HackEvent>(eventKey(id)))) return null;
  return store.update<HackEvent>(eventKey(id), (cur) => {
    if (!cur) throw new RuleError(404, "No such event.");
    return change(cur);
  });
}
