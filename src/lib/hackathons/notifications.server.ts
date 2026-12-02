// Where notifications live, in the hackathons store (compare-and-swap writes):
//
//   notes/<account>       that account's box: its latest items and readAt
//   notes-all             new hackathons, for everyone (merged when read)
//   notes-event/<id>      a hosted event's updates, for its participants
//
// Telling people is never part of what they were told about: every write
// here catches and logs its own failure, so a notification that cannot be
// saved never fails the invitation, comment or result that caused it.

import { UNCHANGED, type DocStore } from "@/lib/records/doc-store.server";
import { EVENT_ID, pid } from "./model";
import {
  EVENT_FEEDS_READ,
  EVENT_FEED_MAX,
  GLOBAL_FEED_MAX,
  addLike,
  addNote,
  addToFeed,
  markRead,
  mergeNotes,
  newNoteId,
  type Feed,
  type Note,
  type NoteBox,
  type NoteKind,
  type NoteLink,
  type NoteView,
} from "./notifications";
import { eventsJoined } from "./projects.server";

const ACCOUNT = /^[a-z0-9_:.-]{3,80}$/;
const boxKey = (account: string) => `notes/${pid(account)}`;
const GLOBAL = "notes-all";
const eventFeedKey = (id: string) => `notes-event/${id}`;

export interface NewNote {
  kind: NoteKind;
  text: string;
  link: NoteLink;
  /** Who did it: not told about it themselves, except for results
   *  (RESULT_KINDS), which every member of the team gets. */
  actor?: string | null;
  key?: string;
}

async function safely(what: string, work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch (error) {
    console.error(`notifications: ${what}:`, error);
  }
}

function build(n: NewNote, now: number): Note {
  return {
    id: newNoteId(),
    kind: n.kind,
    text: n.text,
    link: n.link,
    at: now,
    ...(n.actor ? { actor: pid(n.actor) } : {}),
    ...(n.key ? { key: n.key } : {}),
  };
}

/** Results of judging: an organiser on the team still hears about them, since
 *  the note is the team's record of the outcome, not news of their own act. */
const RESULT_KINDS: ReadonlySet<NoteKind> = new Set<NoteKind>(["shortlisted", "won"]);

/** Tell each recipient (except the actor, for anything but a result). Never
 *  throws. */
export async function notify(
  store: DocStore | null,
  recipients: Iterable<string | null | undefined>,
  note: NewNote,
  now = Date.now(),
): Promise<void> {
  if (!store) return;
  const actor = note.actor && !RESULT_KINDS.has(note.kind) ? pid(note.actor) : null;
  const to = [...new Set([...recipients].filter((r): r is string => !!r).map(pid))].filter(
    (r) => r !== actor && ACCOUNT.test(r),
  );
  await Promise.all(
    to.map((r) =>
      safely(`${note.kind} for ${r}`, () =>
        store.update<NoteBox>(boxKey(r), (cur) => addNote(cur, build(note, now))),
      ),
    ),
  );
}

/** A like on a project, folded into the team's open like line. Never throws. */
export async function notifyLike(
  store: DocStore | null,
  team: string[],
  like: { projectId: string; projectTitle: string; actor: string; actorName: string },
  now = Date.now(),
): Promise<void> {
  if (!store) return;
  const actor = pid(like.actor);
  const to = [...new Set(team.map(pid))].filter((r) => r !== actor && ACCOUNT.test(r));
  await Promise.all(
    to.map((r) =>
      safely(`like for ${r}`, () =>
        store.updateIf<NoteBox>(
          boxKey(r),
          (cur) => addLike(cur, { ...like, id: newNoteId(), at: now }) ?? UNCHANGED,
        ),
      ),
    ),
  );
}

/** Tell everyone (new hackathons): one write to the global feed. A key seen
 *  before is not broadcast again. Never throws. */
export async function broadcast(store: DocStore | null, note: NewNote, now = Date.now()) {
  if (!store) return;
  feedCache.delete(GLOBAL);
  await safely(`broadcast ${note.kind}`, () =>
    store.updateIf<Feed>(
      GLOBAL,
      (cur) => addToFeed(cur, build(note, now), GLOBAL_FEED_MAX) ?? UNCHANGED,
    ),
  );
  feedCache.delete(GLOBAL);
}

/** Tell an event's participants (organisers' updates): one write to the
 *  event's feed. Never throws. */
export async function postToEvent(
  store: DocStore | null,
  eventId: string,
  note: NewNote,
  now = Date.now(),
) {
  if (!store || !EVENT_ID.test(eventId)) return;
  feedCache.delete(eventFeedKey(eventId));
  await safely(`event ${eventId} ${note.kind}`, () =>
    store.updateIf<Feed>(
      eventFeedKey(eventId),
      (cur) => addToFeed(cur, build(note, now), EVENT_FEED_MAX) ?? UNCHANGED,
    ),
  );
  feedCache.delete(eventFeedKey(eventId));
}

// The shared feeds are read on every poll by everyone: keep them a few
// seconds per server instance.
const FEED_TTL_MS = 15_000;
const feedCache = new Map<string, { at: number; feed: Feed | null }>();

async function readFeed(store: DocStore, key: string, now: number): Promise<Feed | null> {
  const hit = feedCache.get(key);
  if (hit && now >= hit.at && now - hit.at < FEED_TTL_MS) return hit.feed;
  const feed = await store.get<Feed>(key).catch(() => null);
  feedCache.set(key, { at: now, feed });
  if (feedCache.size > 500) feedCache.delete(feedCache.keys().next().value!);
  return feed;
}

/** Forget cached feeds (tests, and after this instance writes one). */
export function clearFeedCache() {
  feedCache.clear();
}

/** An account's notifications, newest first, with the unread count. */
export async function notificationsFor(
  store: DocStore,
  user: { id: string; createdAt: number },
  now = Date.now(),
): Promise<{ items: NoteView[]; unread: number }> {
  const me = pid(user.id);
  const [box, global, joined] = await Promise.all([
    store.get<NoteBox>(boxKey(me)),
    readFeed(store, GLOBAL, now),
    eventsJoined(store, me),
  ]);
  const events = await Promise.all(
    joined.slice(0, EVENT_FEEDS_READ).map(async (e) => ({
      feed: EVENT_ID.test(e.id) ? await readFeed(store, eventFeedKey(e.id), now) : null,
      since: e.at ?? user.createdAt,
    })),
  );
  return mergeNotes({ viewer: me, box, global, since: user.createdAt, events });
}

/** Mark one notification, or all, as read. */
export async function markNotesRead(
  store: DocStore,
  account: string,
  which: "all" | string,
  now = Date.now(),
): Promise<void> {
  await store.update<NoteBox>(boxKey(account), (cur) => markRead(cur, which, now));
}

/** Empty an account's box (when the account is deleted). */
export async function forgetNotifications(store: DocStore, account: string): Promise<void> {
  await store.update<NoteBox>(boxKey(account), () => ({ items: [], readAt: 0 }));
}
