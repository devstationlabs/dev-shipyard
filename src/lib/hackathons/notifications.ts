// Notifications: the bell in the hackathon app's header. Pure rules and
// shapes only; notifications.server.ts stores them and the API serves them.
//
// Where they come from:
//   - each account's own box (`notes/<account>`): invitations (to an event
//     team, a project or a standing team), teammates joining, shortlists,
//     wins, comments, likes. Written once per recipient
//     when the thing happens, never for the person who did it.
//   - one global feed (`notes-all`): new hackathons, for everyone. Merged into
//     each account's list when read, showing only items after the account was
//     created, so publishing an event writes one document, not one per person.
//   - one feed per hosted event (`notes-event/<id>`): organisers' updates,
//     merged into the lists of the people registered for it.
//
// A box keeps the latest NOTES_MAX items and a `readAt` time: anything newer
// is unread, unless it was read on its own (`read`, a short list of ids).

import { pid } from "./model";

export const NOTES_MAX = 100;
export const READ_IDS_MAX = 200;
export const GLOBAL_FEED_MAX = 100;
export const EVENT_FEED_MAX = 30;
/** How many of the events someone joined (most recent first) feed their list. */
export const EVENT_FEEDS_READ = 20;
/** Who liked, remembered per like notification so likes are not repeated. */
const LIKERS_MAX = 50;

/** Every kind here is sent somewhere (a test checks). Joining a team is always
 *  the joiner's own act, so the captain hears of it as "team-joined". */
export const NOTE_KINDS = [
  "new-hackathon",
  "team-invite",
  "team-joined",
  "shortlisted",
  "won",
  "comment",
  "reply",
  "like",
  "event-update",
] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

/** Where a notification leads: an event page (optionally a tab), a project or
 *  a standing team (teams.ts). */
export type NoteLink =
  | { to: "event"; id: string; tab?: "overview" | "participants" | "projects" | "updates" }
  | { to: "project"; id: string }
  | { to: "team"; id: string };

export interface Note {
  id: string;
  kind: NoteKind;
  /** One short line, written when it happened. */
  text: string;
  link: NoteLink;
  at: number;
  /** Who did it (account id), so they never see their own. */
  actor?: string;
  /** Items with the same key are one thread: a repeated broadcast is
   *  skipped, likes on one project are folded into one line. */
  key?: string;
  /** Likes: who liked, and how many. */
  actors?: string[];
  count?: number;
}

export interface NoteBox {
  items: Note[];
  /** Everything at or before this time is read. */
  readAt: number;
  /** Items read one at a time since. */
  read?: string[];
}

export interface Feed {
  items: Note[];
}

/** A notification as the browser gets it. */
export interface NoteView {
  id: string;
  kind: NoteKind;
  text: string;
  link: NoteLink;
  at: number;
  unread: boolean;
}

export const NOTE_ID = /^n-[a-z0-9]{6,32}$/;

export function newNoteId(rand: () => string = () => Math.random().toString(36).slice(2, 12)) {
  return `n-${Date.now().toString(36)}${rand().replace(/[^a-z0-9]/g, "")}`.slice(0, 34);
}

const emptyBox = (): NoteBox => ({ items: [], readAt: 0 });

/** Add a notification to a box, newest first, keeping the latest `max`. */
export function addNote(box: NoteBox | null, note: Note, max = NOTES_MAX): NoteBox {
  const b = box ?? emptyBox();
  return { ...b, items: [note, ...b.items.filter((n) => n.id !== note.id)].slice(0, max) };
}

/** Add to a feed, skipping an item whose key is already there. Null when
 *  nothing changes. */
export function addToFeed(feed: Feed | null, note: Note, max: number): Feed | null {
  const items = feed?.items ?? [];
  if (note.key && items.some((n) => n.key === note.key)) return null;
  return { items: [note, ...items].slice(0, max) };
}

export function isUnread(box: Pick<NoteBox, "readAt" | "read"> | null, note: Note): boolean {
  if (!box) return true;
  return note.at > box.readAt && !(box.read ?? []).includes(note.id);
}

/** A like on a project. The first like makes a line; more likes while that
 *  line is unread fold into it ("Ana and 3 others liked …"). Someone who
 *  liked before is not counted again (liking, unliking and liking again does
 *  not notify twice). Null when nothing changes. */
export function addLike(
  box: NoteBox | null,
  like: {
    id: string;
    projectId: string;
    projectTitle: string;
    actor: string;
    actorName: string;
    at: number;
  },
): NoteBox | null {
  const b = box ?? emptyBox();
  const key = `like:${like.projectId}`;
  const who = pid(like.actor);
  const mine = b.items.filter((n) => n.key === key);
  if (mine.some((n) => (n.actors ?? []).includes(who))) return null;
  const open = mine.find((n) => isUnread(b, n));
  const count = (open?.count ?? 0) + 1;
  const text =
    count === 1
      ? `${like.actorName} liked ${like.projectTitle}`
      : `${like.actorName} and ${count - 1} ${count - 1 === 1 ? "other" : "others"} liked ${like.projectTitle}`;
  const note: Note = {
    id: open?.id ?? like.id,
    kind: "like",
    text,
    link: { to: "project", id: like.projectId },
    at: like.at,
    actor: who,
    key,
    actors: [who, ...(open?.actors ?? [])].slice(0, LIKERS_MAX),
    count,
  };
  // Earlier, read like lines keep their likers so nobody is told twice.
  return addNote(b, note);
}

/** Mark one notification, or all of them, as read. */
export function markRead(box: NoteBox | null, which: "all" | string, now: number): NoteBox {
  const b = box ?? emptyBox();
  if (which === "all") return { ...b, readAt: Math.max(b.readAt, now), read: [] };
  const read = [which, ...(b.read ?? []).filter((x) => x !== which)].slice(0, READ_IDS_MAX);
  return { ...b, read };
}

/** Someone's list: their own box, the global feed from after they signed up,
 *  and the updates of events they joined from after they joined, minus what
 *  they did themselves. Newest first, at most NOTES_MAX. */
export function mergeNotes(input: {
  viewer: string;
  box: NoteBox | null;
  global: Feed | null;
  /** Account creation time: broadcasts before it are not shown. */
  since: number;
  events: Array<{ feed: Feed | null; since: number }>;
}): { items: NoteView[]; unread: number } {
  const me = pid(input.viewer);
  const notMine = (n: Note) => !n.actor || n.actor !== me;
  const all: Note[] = [
    ...(input.box?.items ?? []),
    ...(input.global?.items ?? []).filter((n) => n.at > input.since && notMine(n)),
    ...input.events.flatMap((e) =>
      (e.feed?.items ?? []).filter((n) => n.at > e.since && notMine(n)),
    ),
  ];
  const seen = new Set<string>();
  const items = all
    .filter((n) => (seen.has(n.id) ? false : (seen.add(n.id), true)))
    .sort((a, b) => b.at - a.at)
    .slice(0, NOTES_MAX)
    .map((n) => ({
      id: n.id,
      kind: n.kind,
      text: n.text,
      link: n.link,
      at: n.at,
      unread: isUnread(input.box, n),
    }));
  return { items, unread: items.filter((n) => n.unread).length };
}

// --- what each says ---------------------------------------------------------------

/** "Ana invited you to Orbit", or "… to their team in QIE Winter Build". */
export function inviteText(actorName: string, team: string, eventTitle: string): string {
  return team.trim()
    ? `${actorName} invited you to ${team.trim()}`
    : `${actorName} invited you to their team in ${eventTitle}`;
}

export function teamLabel(team: string, eventTitle: string): string {
  return team.trim() || `the team in ${eventTitle}`;
}

/** "You won 1st place in QIE Winter Build"; a prize just called "Winner"
 *  reads "Your build Payroll Stream won in QIE Winter Build". */
export function wonText(prize: string, buildTitle: string, eventTitle: string): string {
  const p = prize.trim();
  return p && !/^winners?$/i.test(p)
    ? `${buildTitle} won ${p} in ${eventTitle}. Well done to the whole team!`
    : `${buildTitle} is a winner of ${eventTitle}. Well done to the whole team!`;
}

/** The line for a build that made the shortlist. */
export function shortlistedText(buildTitle: string, eventTitle: string): string {
  return `${buildTitle} made the shortlist for ${eventTitle}. The judges are now choosing the winners. Good luck!`;
}

/** The heading a notification shows above its line, by kind. Results lead
 *  with congratulations; the rest name what happened. */
export const NOTE_TITLES: Record<NoteKind, string> = {
  "new-hackathon": "New hackathon",
  "team-invite": "Team invitation",
  "team-joined": "New teammate",
  shortlisted: "Congratulations! 🎉 You made the shortlist",
  won: "Congratulations! 🏆 You're a winner",
  comment: "New comment",
  reply: "New reply",
  like: "New like",
  "event-update": "Update from the organisers",
};
