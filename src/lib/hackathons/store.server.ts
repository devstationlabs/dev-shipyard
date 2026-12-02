// Where events live, in the console's own store (Netlify Blobs in production,
// a folder elsewhere; records/doc-store.server). Every write is
// compare-and-swap, so two people acting at once cannot overwrite each other,
// and the pieces are small so they rarely collide:
//
//   index                               the ids of every event
//   events/<id>                         the event (organisers' writes)
//   events/<id>/summary                 what the list of events shows of it,
//                                       with its counts (see "the index")
//   events/<id>/entries/<0..SHARDS-1>   entries, spread by participant
//   events/<id>/contracts/<chain>-<a>   which entrant holds a contract
//   events/<id>/proofs/<submissionId>   judges' on-chain checks, kept
//   payout-tx/<chain>-<hash>            which prize a payment was recorded for,
//                                       across every event

import { UNCHANGED, docStore, type DocStore } from "@/lib/records/doc-store.server";
import {
  EVENT_ID,
  RuleError,
  normaliseEvent,
  pid,
  summarise,
  type Entries,
  type Entry,
  type EventSummary,
  type HackEvent,
} from "./model";
import type { EntryProof } from "./proof.server";
import { inChunks, withRetry } from "./retry.server";

const STORE = "hackathons";
const INDEX = "index";
export const SHARDS = 16;
const eventKey = (id: string) => `events/${id}`;
const shardKey = (id: string, n: number) => `events/${id}/entries/${n}`;
const contractKey = (id: string, chainId: number, address: string) =>
  `events/${id}/contracts/${chainId}-${address.toLowerCase()}`;
const proofKey = (id: string, submissionId: string) => `events/${id}/proofs/${submissionId}`;
const payoutKey = (chainId: number, hash: string) => `payout-tx/${chainId}-${hash.toLowerCase()}`;

interface Index {
  ids: string[];
  /** Summaries as older stores kept them; read only when an event's own
   *  summary document is missing. */
  summaries?: Record<string, EventSummary & { countsAt?: number }>;
}
interface Shard {
  entries: Record<string, Entry>;
}

export async function hackathonStore(): Promise<DocStore | null> {
  return docStore(STORE);
}

/** Which shard a participant's entry lives in (FNV-1a of the id, so account
 *  ids and wallets alike spread evenly). */
export function shardOf(participant: string): number {
  let h = 0x811c9dc5;
  for (const ch of pid(participant)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % SHARDS;
}

/** The most entries one shard may hold: a hard ceiling under the event's
 *  limit (checked across all shards before a write), so a shard can never
 *  grow without bound even if that check races. */
export function shardCap(maxEntries: number): number {
  return Math.ceil(maxEntries / SHARDS) * 2 + 8;
}

// --- events ----------------------------------------------------------------------

export async function readEvent(store: DocStore, id: string): Promise<HackEvent | null> {
  if (!EVENT_ID.test(id)) return null;
  const raw = await store.get<HackEvent>(eventKey(id));
  return raw ? normaliseEvent(raw) : null;
}

/** Save a new event and add it to the index. Creating again with the same
 *  retry key returns the event already made (and repairs the index if the
 *  first attempt stopped before writing it). */
export async function insertEvent(store: DocStore, event: HackEvent): Promise<HackEvent> {
  const saved = await store.update<HackEvent>(eventKey(event.id), (cur) => {
    if (cur) {
      if (event.createKey && cur.createKey === event.createKey && cur.createdBy === event.createdBy)
        return cur;
      throw new RuleError(409, "An event with that id already exists.");
    }
    return event;
  });
  const normal = normaliseEvent(saved);
  await putSummary(store, normal, { participants: 0, entries: 0 }, false);
  await addToIndex(store, normal.id);
  return normal;
}

/** Apply a change to an event; the change may throw to refuse it. Null when
 *  there is no such event. Keeps the index summary in step. */
export async function changeEvent(
  store: DocStore,
  id: string,
  change: (current: HackEvent) => HackEvent,
): Promise<HackEvent | null> {
  if (!EVENT_ID.test(id)) return null;
  if (!(await store.get<HackEvent>(eventKey(id)))) return null;
  const saved = normaliseEvent(
    await store.update<HackEvent>(eventKey(id), (cur) => {
      if (!cur) throw new RuleError(404, "No such event.");
      return change(normaliseEvent(cur));
    }),
  );
  // Logged by putSummary; listing repairs a summary that did not follow.
  await putSummary(store, saved, null, false).catch(() => undefined);
  return saved;
}

// --- the index ---------------------------------------------------------------------
//
// Each event's summary has a document of its own (events/<id>/summary), so
// keeping one event's counts current never contends with another event's
// writes; the index document holds only the ids (written when an event is
// created). Older stores kept every summary inside the index: those are read
// when an event's own summary is missing, and replaced by it.
//
// Summaries are derived, so they can drift from the record (a write that
// failed after the event was saved). Listing repairs them: each refresh of
// the list (at most once per SUMMARIES_TTL_MS on an instance) reads every
// event's record, answers from it (only the counts come from the summary),
// rewrites a summary that differs, and leaves out an id with no record.

type StoredSummary = EventSummary & { countsAt?: number };
const summaryKey = (id: string) => `events/${id}/summary`;

export const SUMMARIES_TTL_MS = 30_000;
const listCache = new WeakMap<DocStore, { at: number; list: EventSummary[] }>();

/** Whether two summaries say the same, the counts aside. */
function sameButCounts(a: StoredSummary, b: StoredSummary): boolean {
  const strip = ({ participants: _p, entries: _e, countsAt: _c, ...rest }: StoredSummary) => rest;
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
}

async function addToIndex(store: DocStore, id: string): Promise<void> {
  await withRetry(`events index: adding ${id}`, () =>
    store.updateIf<Index>(INDEX, (cur) =>
      cur?.ids.includes(id) ? UNCHANGED : { ...cur, ids: [...(cur?.ids ?? []), id] },
    ),
  );
  listCache.delete(store);
}

/** Write an event's summary. `counts` null keeps the counts already there;
 *  `onlyIfStale` skips the write when the summary already says the same as
 *  the record and its counts are equal or were written in the last minute
 *  (event pages call this on every view). Retries, and logs a failure. */
export async function putSummary(
  store: DocStore,
  event: HackEvent,
  counts: { participants: number; entries: number } | null,
  onlyIfStale: boolean,
  now = Date.now(),
): Promise<void> {
  const prev =
    (await store.get<StoredSummary>(summaryKey(event.id))) ??
    (await store.get<Index>(INDEX))?.summaries?.[event.id] ??
    null;
  if (onlyIfStale && prev && counts) {
    const next = summarise(event, counts);
    const sameCounts = prev.participants === counts.participants && prev.entries === counts.entries;
    if (sameButCounts(prev, next) && (sameCounts || now - (prev.countsAt ?? 0) < 60_000)) return;
  }
  await withRetry(`events index: summary of ${event.id}`, () =>
    store.update<StoredSummary>(summaryKey(event.id), (cur) => {
      const was = cur ?? prev;
      const c = counts ?? { participants: was?.participants ?? 0, entries: was?.entries ?? 0 };
      return { ...summarise(event, c), countsAt: counts ? now : (was?.countsAt ?? 0) };
    }),
  );
  listCache.delete(store);
}

/** Every event's summary, checked against its record (see above). Kept on
 *  this instance for SUMMARIES_TTL_MS; this instance's own writes drop it. */
export async function listSummaries(store: DocStore, now = Date.now()): Promise<EventSummary[]> {
  const hit = listCache.get(store);
  if (hit && now >= hit.at && now - hit.at < SUMMARIES_TTL_MS) return hit.list;
  const index = (await store.get<Index>(INDEX)) ?? { ids: [] };
  const legacy = index.summaries ?? {};
  const read = await inChunks([...new Set(index.ids)], 8, async (id) => {
    let own: StoredSummary | null = null;
    try {
      let event: HackEvent | null;
      [event, own] = await Promise.all([
        readEvent(store, id),
        store.get<StoredSummary>(summaryKey(id)),
      ]);
      if (!event) {
        console.error(`hackathons: the events index lists ${id}, which has no record`);
        return null;
      }
      const stored = own ?? legacy[id] ?? null;
      let counts = stored ? { participants: stored.participants, entries: stored.entries } : null;
      if (!counts) {
        const list = Object.values(await readEntries(store, id));
        counts = { participants: list.length, entries: list.filter((x) => x.submission).length };
      }
      const fresh = summarise(event, counts);
      if (!own || !sameButCounts(own, fresh)) {
        if (own) console.error(`hackathons: the summary of ${id} was out of date; repairing`);
        await putSummary(store, event, stored ? null : counts, false, now).catch(() => undefined);
      }
      return fresh;
    } catch (err) {
      // One unreadable event must not empty the list: answer what is stored.
      console.error(`hackathons: could not check the summary of ${id}:`, err);
      const stored = own ?? legacy[id];
      if (!stored) return null;
      const { countsAt: _c, ...summary } = stored;
      return summary;
    }
  });
  const list = read.filter((s): s is EventSummary => !!s);
  listCache.set(store, { at: now, list });
  return list;
}

// --- entries -----------------------------------------------------------------------

export async function readEntries(store: DocStore, id: string): Promise<Entries> {
  if (!EVENT_ID.test(id)) return {};
  const shards = await Promise.all(
    Array.from({ length: SHARDS }, (_, n) => store.get<Shard>(shardKey(id, n))),
  );
  const out: Entries = {};
  for (const s of shards) Object.assign(out, s?.entries ?? {});
  return out;
}

/** Change one participant's entry (null removes it). The change sees the
 *  current entry and may throw to refuse. */
export async function updateEntry(
  store: DocStore,
  id: string,
  participant: string,
  maxEntries: number,
  change: (current: Entry | null) => Entry | null,
): Promise<Entry | null> {
  const w = pid(participant);
  let result: Entry | null = null;
  await store.update<Shard>(shardKey(id, shardOf(w)), (cur) => {
    const entries = { ...(cur?.entries ?? {}) };
    const before = entries[w] ?? null;
    result = change(before);
    if (result) {
      if (!before && Object.keys(entries).length >= shardCap(maxEntries))
        throw new RuleError(409, "This event is full.");
      entries[w] = result;
    } else {
      delete entries[w];
    }
    return { entries };
  });
  return result;
}

// --- contracts: one entrant per contract ---------------------------------------------

/** Hold a contract for an entrant; refused when another entrant holds it. */
export async function holdContract(
  store: DocStore,
  id: string,
  chainId: number,
  address: string,
  participant: string,
): Promise<void> {
  if (!address) return; // an entry without a contract (requireContract off)
  const w = pid(participant);
  await store.update<{ holder: string | null }>(contractKey(id, chainId, address), (cur) => {
    if (cur?.holder && cur.holder !== w)
      throw new RuleError(409, "That contract is already in another entry.");
    return { holder: w };
  });
}

export async function releaseContract(
  store: DocStore,
  id: string,
  chainId: number,
  address: string,
  participant: string,
): Promise<void> {
  if (!address) return;
  const w = pid(participant);
  await store.update<{ holder: string | null }>(contractKey(id, chainId, address), (cur) =>
    cur?.holder === w ? { holder: null } : (cur ?? { holder: null }),
  );
}

// --- payouts: one prize per transaction, across every event ----------------------------

interface PayoutClaim {
  /** Which request made the reservation: only it may release it. */
  token?: string;
  eventId: string;
  winnerId: string;
  at: number;
  released?: boolean;
}

/** Reserve a transaction for one prize. Refused when it backs another prize
 *  anywhere on DevStation. */
/**
 * Reserve a payment transaction for one prize. Returns a release function
 * for a reservation THIS call created, or null when the same prize had already
 * reserved it (a retry, or a duplicate request running at the same time):
 * only the request that made a reservation may give it back. Throws when the
 * transaction is reserved for any other prize, in any event.
 */
export async function reservePayoutTx(
  store: DocStore,
  chainId: number,
  hash: string,
  eventId: string,
  winnerId: string,
  now: number,
): Promise<(() => Promise<void>) | null> {
  let created = false;
  const token = `${now}-${Math.random().toString(36).slice(2, 10)}`;
  await store.update<PayoutClaim>(payoutKey(chainId, hash), (cur) => {
    created = false;
    if (cur && !cur.released) {
      if (cur.eventId !== eventId || cur.winnerId !== winnerId)
        throw new RuleError(409, "That transaction is already recorded as another prize's payout.");
      return cur;
    }
    created = true;
    return { eventId, winnerId, at: now, token };
  });
  if (!created) return null;
  return async () => {
    await store.update<PayoutClaim>(payoutKey(chainId, hash), (cur) =>
      cur && cur.token === token && !cur.released
        ? { ...cur, released: true }
        : (cur ?? { eventId, winnerId, at: 0, released: true }),
    );
  };
}

// --- judges' proofs ------------------------------------------------------------------

export interface StoredProof {
  proof: EntryProof;
  /** What it was checked for: a changed contract or team needs a new check. */
  basis: string;
}

export async function readProof(
  store: DocStore,
  id: string,
  submissionId: string,
): Promise<StoredProof | null> {
  if (!/^[a-z0-9-]{1,80}$/.test(submissionId)) return null;
  return store.get<StoredProof>(proofKey(id, submissionId));
}

export async function saveProof(
  store: DocStore,
  id: string,
  submissionId: string,
  value: StoredProof,
): Promise<void> {
  if (!/^[a-z0-9-]{1,80}$/.test(submissionId)) return;
  await store.update<StoredProof>(proofKey(id, submissionId), () => value);
}
