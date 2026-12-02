import { describe, expect, it } from "bun:test";
import { createEvent, eventInputSchema, newId, type HackEvent } from "./model";
import {
  SUMMARIES_TTL_MS,
  changeEvent,
  hackathonStore,
  insertEvent,
  listSummaries,
  putSummary,
} from "./store.server";

// The list of events (store.server.ts "the index"): each event's summary in
// its own document, repaired from the record when the list is refreshed, and
// never listing an event whose record is gone.

const DAY = 86400_000;
const T = Date.now();

async function made(title: string, published = true): Promise<HackEvent> {
  const store = (await hackathonStore())!;
  const input = eventInputSchema.parse({
    kind: "hackathon",
    title,
    host: "Index host",
    startsAt: T - DAY,
    deadline: T + 7 * DAY,
    published,
  });
  return insertEvent(store, createEvent(input, "u_indexhost", T, newId("index-test")));
}

/** A moment after every instance cache has expired. */
let later = T;
const refresh = () => (later += SUMMARIES_TTL_MS + 1000);

describe("the events index", () => {
  it("rewrites a summary whose title changed even when the counts did not", async () => {
    const store = (await hackathonStore())!;
    const e = await made(`Index Cup ${T}`);
    await putSummary(store, e, { participants: 3, entries: 1 }, false);
    // Renamed behind the summary's back (as if the summary write had failed).
    const renamed = { ...e, title: `Index Cup renamed ${T}` };
    await store.update<HackEvent>(`events/${e.id}`, () => renamed);
    // Same counts: the old code skipped this write.
    await putSummary(store, renamed, { participants: 3, entries: 1 }, true);
    const own = await store.get<{ title: string; participants: number }>(`events/${e.id}/summary`);
    expect(own).toMatchObject({ title: `Index Cup renamed ${T}`, participants: 3 });
  });

  it("still skips a write when nothing changed", async () => {
    const store = (await hackathonStore())!;
    const e = await made(`Quiet Cup ${T}`);
    await putSummary(store, e, { participants: 2, entries: 0 }, false, T);
    const before = await store.get<{ countsAt: number }>(`events/${e.id}/summary`);
    await putSummary(store, e, { participants: 2, entries: 0 }, true, T + 5 * 60_000);
    expect(await store.get<{ countsAt: number }>(`events/${e.id}/summary`)).toEqual(before);
  });

  it("lists from the record: an unpublished event is a draft, and the summary is repaired", async () => {
    const store = (await hackathonStore())!;
    const e = await made(`Drift Cup ${T}`);
    expect((await listSummaries(store, refresh())).find((s) => s.id === e.id)?.published).toBe(
      true,
    );
    // Unpublished and moved, and the summary write lost.
    await store.update<HackEvent>(`events/${e.id}`, (cur) => ({
      ...cur!,
      published: false,
      deadline: T + 9 * DAY,
    }));
    const listed = (await listSummaries(store, refresh())).find((s) => s.id === e.id);
    expect(listed).toMatchObject({ published: false, deadline: T + 9 * DAY });
    const own = await store.get<{ published: boolean }>(`events/${e.id}/summary`);
    expect(own?.published).toBe(false);
  });

  it("never lists an id whose record is missing", async () => {
    const store = (await hackathonStore())!;
    const ghost = newId("index-ghost");
    await store.update<{ ids: string[] }>("index", (cur) => ({
      ...cur,
      ids: [...(cur?.ids ?? []), ghost],
    }));
    expect((await listSummaries(store, refresh())).map((s) => s.id)).not.toContain(ghost);
  });

  it("reads summaries kept in the index by older stores, and moves them out", async () => {
    const store = (await hackathonStore())!;
    const e = await made(`Legacy Cup ${T}`);
    const { participants: _p, ...rest } = (await store.get<Record<string, unknown>>(
      `events/${e.id}/summary`,
    ))!;
    // As an older store had it: no summary document, the summary in the index.
    await store.update(`events/${e.id}/summary`, () => null as unknown as object);
    await store.update<{ ids: string[]; summaries?: Record<string, unknown> }>("index", (cur) => ({
      ids: cur!.ids,
      summaries: { ...(cur?.summaries ?? {}), [e.id]: { ...rest, participants: 7 } },
    }));
    const listed = (await listSummaries(store, refresh())).find((s) => s.id === e.id);
    expect(listed?.participants).toBe(7);
    expect(
      (await store.get<{ participants: number }>(`events/${e.id}/summary`))?.participants,
    ).toBe(7);
  });

  it("a change to an event is listed at once on this instance", async () => {
    const store = (await hackathonStore())!;
    const e = await made(`Fresh Cup ${T}`);
    await listSummaries(store);
    await changeEvent(store, e.id, (cur) => ({ ...cur, tagline: "Now with prizes" }));
    expect((await listSummaries(store)).find((s) => s.id === e.id)?.tagline).toBe(
      "Now with prizes",
    );
  });
});
