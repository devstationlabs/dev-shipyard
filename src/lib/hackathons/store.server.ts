// Where events live, in the console's own store (Netlify Blobs in production,
// a folder elsewhere; records/doc-store.server). Every write is
// compare-and-swap, so two people acting at once cannot overwrite each other,
// and the pieces are small so they rarely collide:
//
//   index                               ids plus a summary of each event, so
//                                       listing reads one document
//   events/<id>                         the event (organisers' writes)
//   events/<id>/entries/<0..SHARDS-1>   entries, spread by participant
//   events/<id>/contracts/<chain>-<a>   which entrant holds a contract
//   events/<id>/proofs/<submissionId>   judges' on-chain checks, kept
//   payout-tx/<chain>-<hash>            which prize a payment was recorded for,
//                                       across every event

import { docStore, type DocStore } from "@/lib/records/doc-store.server";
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
  await putSummary(store, saved, null, false).catch((err) =>
    console.error("hackathons: index summary not updated:", err),
  );
  return saved;
}

// --- the index ---------------------------------------------------------------------

/** Write an event's summary into the index. `counts` null keeps the counts
 *  already there; `onlyIfStale` skips a write when the counts are recent. */
export async function putSummary(
  store: DocStore,
  event: HackEvent,
  counts: { participants: number; entries: number } | null,
  onlyIfStale: boolean,
  now = Date.now(),
): Promise<void> {
  const current = await store.get<Index>(INDEX);
  const prev = current?.summaries?.[event.id];
  if (onlyIfStale && prev && counts) {
    const same = prev.participants === counts.participants && prev.entries === counts.entries;
    if (same || now - (prev.countsAt ?? 0) < 60_000) return;
  }
  await store.update<Index>(INDEX, (cur) => {
    const was = cur?.summaries?.[event.id];
    const c = counts ?? {
      participants: was?.participants ?? 0,
      entries: was?.entries ?? 0,
    };
    return {
      ids: [...new Set([...(cur?.ids ?? []), event.id])],
      summaries: {
        ...(cur?.summaries ?? {}),
        [event.id]: { ...summarise(event, c), countsAt: counts ? now : (was?.countsAt ?? 0) },
      },
    };
  });
}

/** Every event's summary. Events from before summaries were kept are read
 *  once and summarised into the index. */
export async function listSummaries(store: DocStore): Promise<EventSummary[]> {
  const index = (await store.get<Index>(INDEX)) ?? { ids: [] };
  const have = index.summaries ?? {};
  const missing = index.ids.filter((id) => !have[id]);
  const filled = await Promise.all(
    missing.map(async (id) => {
      const e = await readEvent(store, id);
      if (!e) return null;
      const entries = await readEntries(store, id);
      const list = Object.values(entries);
      const counts = {
        participants: list.length,
        entries: list.filter((x) => x.submission).length,
      };
      await putSummary(store, e, counts, false).catch(() => undefined);
      return summarise(e, counts);
    }),
  );
  return [
    ...index.ids.map((id) => have[id]).filter((s): s is EventSummary => !!s),
    ...filled.filter((s): s is EventSummary => !!s),
  ].map(({ countsAt: _c, ...s }: EventSummary & { countsAt?: number }) => s);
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
