import { afterAll, beforeAll, describe, expect, it, setSystemTime } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { QIE_HACKATHON_3 } from "./featured";
import { participantsLabel } from "./format";
import { listItem, summarise, type HackEvent } from "./model";
import { HACKATHON_SITE } from "../mail.server";
import {
  NOTES_MAX,
  NOTE_KINDS,
  addLike,
  addNote,
  isUnread,
  markRead,
  mergeNotes,
  shortlistedText,
  wonText,
  type Note,
  type NoteBox,
} from "./notifications";

// Notifications: each event tells the right people (never the one who did
// it), new hackathons reach everyone who signed up before them, read and
// unread are counted, boxes are capped, and a notification that cannot be
// written never fails what caused it. Also: participant counts in the list.

type Handler = (ctx: { request: Request }) => Promise<Response>;
let hacks: Record<string, Handler>;
let projects: Record<string, Handler>;
let builds: Record<string, Handler>;
let notes: Record<string, Handler>;
const sessions: Record<string, string> = {};
const ids: Record<string, string> = {};
const T = Date.now();
const email = (who: string) => `${who}.notes.${T}@example.com`;
// During QIE Hackathon 3.0's submission window, so builds can be added.
const DURING = Date.parse("2026-11-15T12:00:00Z");
const NAMES: Record<string, string> = {
  admin: "Ada Admin",
  ana: "Ana",
  ben: "Ben",
  cai: "Cai",
  dee: "Dee",
  eve: "Eve",
  late: "Lou Late",
};

async function account(who: string) {
  const { userStore, newUserId } = await import("@/lib/users/store.server");
  const { SESSION_COOKIE } = await import("@/lib/users/session.server");
  const { emptyProfile } = await import("@/lib/users/model");
  const users = (await userStore())!;
  const now = Date.now();
  const user = await users.create({
    id: newUserId(),
    email: email(who),
    emailVerified: true,
    name: NAMES[who],
    passwordHash: "x",
    createdAt: now,
    updatedAt: now,
    profile: emptyProfile(),
    sessionEpoch: 1,
  });
  sessions[who] = `${SESSION_COOKIE}=${await users.startSession(user, now)}`;
  ids[who] = user.id;
}

beforeAll(async () => {
  // These tests run in 3.0's submission window, from before QIE closed it.
  QIE_HACKATHON_3.closed = false;
  setSystemTime(new Date(DURING));
  process.env.SESSION_SECRET ??= "test-secret-for-hackathon-tests-0000000000000";
  process.env.HACKATHON_ORGANISERS = email("admin");
  const handlers = (r: unknown) =>
    (r as { options: { server: { handlers: Record<string, Handler> } } }).options.server.handlers;
  hacks = handlers((await import("@/routes/api.hackathons")).Route);
  projects = handlers((await import("@/routes/api.projects")).Route);
  builds = handlers((await import("@/routes/api.featured-builds")).Route);
  notes = handlers((await import("@/routes/api.notifications")).Route);
  for (const who of ["admin", "ana", "ben", "cai", "dee", "eve"]) await account(who);
});

afterAll(() => {
  QIE_HACKATHON_3.closed = true;
  setSystemTime();
});

const call = async (
  h: Record<string, Handler>,
  path: string,
  who: string | null,
  body?: unknown,
) => {
  const res = await h[body === undefined ? "GET" : "POST"]({
    request: new Request(`https://hackathon.example${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "content-type": "application/json",
        ...(who ? { cookie: sessions[who] } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, body: (await res.json()) as any };
};
const H = (who: string | null, body?: unknown, q = "") =>
  call(hacks, `/api/hackathons${q}`, who, body);
const P = (who: string | null, body?: unknown) => call(projects, "/api/projects", who, body);
const B = (who: string | null, body?: unknown) => call(builds, "/api/featured-builds", who, body);
const N = (who: string | null, body?: unknown) => call(notes, "/api/notifications", who, body);

interface Seen {
  id: string;
  kind: string;
  text: string;
  unread: boolean;
  link: { to: string; id: string; tab?: string };
}
async function inbox(who: string): Promise<{ items: Seen[]; unread: number }> {
  const r = await N(who);
  expect(r.status).toBe(200);
  return r.body;
}
const texts = async (who: string) => (await inbox(who)).items.map((n) => n.text);
/** Texts mentioning `needle` (the shared feed also carries other files'
 *  events, so tests look only at their own). */
const about = async (who: string, needle: string) =>
  (await texts(who)).filter((t) => t.includes(needle));

// --- the rules, without storage ----------------------------------------------------

const note = (id: string, at: number, extra: Partial<Note> = {}): Note => ({
  id,
  kind: "comment",
  text: id,
  link: { to: "project", id: "p-abc" },
  at,
  ...extra,
});

describe("notification rules", () => {
  it("keeps the latest NOTES_MAX in a box, newest first", () => {
    let box: NoteBox | null = null;
    for (let i = 0; i < NOTES_MAX + 7; i++) box = addNote(box, note(`n-${i}`, i + 1));
    expect(box!.items).toHaveLength(NOTES_MAX);
    expect(box!.items[0].id).toBe(`n-${NOTES_MAX + 6}`);
    expect(box!.items.at(-1)!.id).toBe("n-7");
  });

  it("counts unread: after readAt and not read on its own", () => {
    let box = addNote(addNote(null, note("n-a", 10)), note("n-b", 20));
    expect(isUnread(box, box.items[0])).toBe(true);
    box = markRead(box, "n-b", 30);
    expect(isUnread(box, box.items.find((n) => n.id === "n-b")!)).toBe(false);
    expect(isUnread(box, box.items.find((n) => n.id === "n-a")!)).toBe(true);
    box = markRead(box, "all", 30);
    expect(box.items.every((n) => !isUnread(box, n))).toBe(true);
    box = addNote(box, note("n-c", 40));
    const merged = mergeNotes({ viewer: "u_me", box, global: null, since: 0, events: [] });
    expect(merged.unread).toBe(1);
    expect(merged.items.map((n) => n.id)).toEqual(["n-c", "n-b", "n-a"]);
  });

  it("merges broadcasts after signup only, and never the viewer's own", () => {
    const global = {
      items: [
        note("n-new", 200, { kind: "new-hackathon", actor: "u_host" }),
        note("n-mine", 150, { kind: "new-hackathon", actor: "u_me" }),
        note("n-old", 50, { kind: "new-hackathon", actor: "u_host" }),
      ],
    };
    const events = [
      {
        feed: { items: [note("n-upd", 300, { actor: "u_host" }), note("n-pre", 90)] },
        since: 100,
      },
    ];
    const merged = mergeNotes({ viewer: "u_me", box: null, global, since: 100, events });
    expect(merged.items.map((n) => n.id)).toEqual(["n-upd", "n-new"]);
    expect(merged.unread).toBe(2);
  });

  it("folds likes into one line and never counts a liker twice", () => {
    const like = (actor: string, name: string, at: number) => ({
      id: `n-like${at}`,
      projectId: "p-abc",
      projectTitle: "Payroll Stream",
      actor,
      actorName: name,
      at,
    });
    let box = addLike(null, like("u_a", "Ana", 1))!;
    expect(box.items.map((n) => n.text)).toEqual(["Ana liked Payroll Stream"]);
    box = addLike(box, like("u_b", "Ben", 2))!;
    box = addLike(box, like("u_c", "Cai", 3))!;
    expect(box.items.map((n) => n.text)).toEqual(["Cai and 2 others liked Payroll Stream"]);
    expect(addLike(box, like("u_b", "Ben", 4))).toBeNull();
    // Once read, a new like starts a new line.
    box = markRead(box, "all", 5);
    box = addLike(box, like("u_d", "Dee", 6))!;
    expect(box.items.map((n) => n.text)).toEqual([
      "Dee liked Payroll Stream",
      "Cai and 2 others liked Payroll Stream",
    ]);
  });

  it("words wins and participant counts plainly", () => {
    expect(wonText("1st place", "Orbit", "Winter Build")).toBe(
      "Orbit won 1st place in Winter Build. Well done to the whole team!",
    );
    expect(wonText("Winner", "Orbit", "Winter Build")).toBe(
      "Orbit is a winner of Winter Build. Well done to the whole team!",
    );
    expect(participantsLabel(1)).toBe("1 participant");
    expect(participantsLabel(0)).toBe("0 participants");
    expect(participantsLabel(1280)).toBe("1,280 participants");
  });
});

// --- through the API -----------------------------------------------------------------

describe("notifications from what happens", () => {
  // Each step a little later than the last, so the order is clear.
  let clock = DURING + 2000;
  const tick = () => setSystemTime(new Date((clock += 10)));
  let eventId = "";
  let title = "";
  let projectId = "";
  const projectTitle = `Payroll Stream ${T}`;

  it("needs a session", async () => {
    expect((await N(null)).status).toBe(401);
    expect((await N(null, { action: "read" })).status).toBe(401);
    expect((await N("ana", { action: "nope" })).status).toBe(400);
  });

  it("tells everyone who signed up before about a new hackathon, but not its host", async () => {
    setSystemTime(new Date(DURING + 1000));
    title = `Winter Build ${T}`;
    const created = await H("admin", {
      action: "create",
      event: {
        kind: "hackathon",
        title,
        host: "Test host",
        startsAt: DURING - 1000,
        deadline: DURING + 86400_000,
        published: true,
        prizes: [{ label: "1st place", amount: "10", currency: "QIE", chainId: 1983 }],
      },
    });
    expect(created.status).toBe(200);
    eventId = created.body.event.id;
    setSystemTime(new Date(DURING + 2000));
    await account("late");
    expect(await about("ana", title)).toEqual([`New hackathon: ${title}`]);
    expect(await about("admin", title)).toEqual([]);
    expect(await about("late", title)).toEqual([]);
    // Saving it again does not announce it twice.
    const draft = await H("admin", {
      action: "create",
      event: {
        kind: "bounty",
        title: `Quiet Bounty ${T}`,
        host: "Test host",
        startsAt: DURING - 1000,
        deadline: DURING + 86400_000,
      },
    });
    expect(draft.status).toBe(200);
    expect(await about("ana", `Quiet Bounty ${T}`)).toEqual([]);
    const ev = (await H("admin", undefined, `?id=${draft.body.event.id}`)).body.event;
    const { id: _i, ...rest } = ev;
    void _i;
    const published = await H("admin", {
      action: "update",
      id: draft.body.event.id,
      event: {
        kind: rest.kind,
        title: rest.title,
        host: rest.host,
        startsAt: rest.startsAt,
        deadline: rest.deadline,
        published: true,
      },
    });
    expect(published.status).toBe(200);
    expect(await about("ben", `Quiet Bounty ${T}`)).toEqual([`New bounty: Quiet Bounty ${T}`]);
  });

  it("tells invitees, and the team when someone joins", async () => {
    tick();
    const reg = await H("ana", {
      action: "register",
      id: eventId,
      registration: { team: "Orbit", invite: [email("ben")] },
    });
    expect(reg.status).toBe(200);
    expect(await about("ben", "Orbit")).toEqual(["Ana invited you to Orbit"]);
    expect(await about("ana", "Orbit")).toEqual([]);
    tick();
    const joined = await H("ben", { action: "join-team", id: eventId, captain: ids.ana });
    expect(joined.status).toBe(200);
    expect(await about("ana", "Orbit")).toEqual(["Ben accepted your invite to Orbit"]);
    expect(await about("ben", "Orbit")).toEqual(["Ana invited you to Orbit"]);
    // Inviting one more tells only the new invitee.
    tick();
    await H("ana", {
      action: "register",
      id: eventId,
      registration: { team: "Orbit", invite: [ids.ben, ids.cai] },
    });
    expect(await about("ben", "invited")).toEqual(["Ana invited you to Orbit"]);
    expect(await about("cai", "Orbit")).toEqual(["Ana invited you to Orbit"]);
    tick();
    await H("cai", { action: "join-team", id: eventId, captain: ids.ana });
    expect(await about("ben", "joined")).toEqual(["Cai joined Orbit"]);
    expect((await about("ana", "Orbit"))[0]).toBe("Cai accepted your invite to Orbit");
    expect(await about("cai", "joined")).toEqual([]);
  });

  it("counts registered people, teammates included, in the list of events", async () => {
    const list = await H(null);
    const item = list.body.events.find((e: { id: string }) => e.id === eventId);
    expect(item.participants).toBe(3);
    // How many have submitted stays hidden while the builds are private.
    expect(item.entries).toBeNull();
    tick();
    await H("eve", { action: "register", id: eventId });
    const again = (await H(null)).body.events.find((e: { id: string }) => e.id === eventId);
    expect(again.participants).toBe(4);
    const view = (await H(null, undefined, `?id=${eventId}`)).body.event;
    expect(view.participantCount).toBe(4);
  });

  it("summaries and list items carry the participant count", () => {
    const ev = {
      id: "count-cup",
      kind: "hackathon",
      title: "Count Cup",
      tagline: "",
      host: "Host",
      published: true,
      startsAt: 1,
      deadline: 2,
      prizes: [],
      organisers: [],
      createdBy: "u_host",
      chains: [1983],
      createdAt: 1,
    } as unknown as HackEvent;
    const s = summarise(ev, { participants: 128, entries: 9 });
    expect(s.participants).toBe(128);
    expect(listItem(s, 3).participants).toBe(128);
  });

  it("tells the whole team when their build is shortlisted, not the organiser", async () => {
    tick();
    const sub = await H("ana", {
      action: "submit",
      id: eventId,
      submission: {
        title: "Orbit Pay",
        description: "Payroll streaming on QIE with QUSDC and a dashboard.",
        chainId: 1983,
        contract: `0x${"7".repeat(40)}`,
        team: "Orbit",
        members: [ids.ben, ids.cai],
      },
    });
    expect(sub.status).toBe(200);
    const listed = (await H("admin", undefined, "?mine=1")).body.events.find(
      (e: { id: string }) => e.id === eventId,
    );
    // The organisers see the count in their list; the public does not.
    expect(listed.entries).toBe(1);
    expect(
      (await H(null)).body.events.find((e: { id: string }) => e.id === eventId).entries,
    ).toBeNull();
    const r = await H("admin", {
      action: "status",
      id: eventId,
      status: { submissionId: sub.body.event.mine.id, status: "shortlisted" },
    });
    expect(r.status).toBe(200);
    const line = shortlistedText("Orbit Pay", title);
    for (const who of ["ana", "ben", "cai"])
      expect(await about(who, "made the shortlist")).toEqual([line]);
    expect(await about("admin", "made the shortlist")).toEqual([]);
    expect(await about("eve", "made the shortlist")).toEqual([]);
  });

  it("brings an event's updates to the people registered for it", async () => {
    tick();
    const r = await H("admin", {
      action: "post-update",
      id: eventId,
      update: { title: "Judging starts Friday", body: "Demos on Friday at noon UTC." },
    });
    expect(r.status).toBe(200);
    const line = `New update in ${title}: Judging starts Friday`;
    for (const who of ["ana", "ben", "cai", "eve"])
      expect(await about(who, "Judging")).toEqual([line]);
    expect(await about("dee", "Judging")).toEqual([]);
    expect(await about("admin", "Judging")).toEqual([]);
    const upd = (await inbox("ana")).items.find((n) => n.text === line)!;
    expect(upd.link).toEqual({ to: "event", id: eventId, tab: "updates" });
  });

  it("tells the winning team when the winners are published", async () => {
    // After the deadline; the clock carries on from here (still within QIE
    // Hackathon 3.0's window for the featured builds below).
    clock = DURING + 2 * 86400_000;
    tick();
    const ev = (await H("admin", undefined, `?id=${eventId}`)).body.event;
    const r = await H("admin", {
      action: "winners",
      id: eventId,
      publish: true,
      winners: { winners: [{ submissionId: ev.submissions[0].id, prizeId: ev.prizes[0].id }] },
    });
    expect(r.status).toBe(200);
    for (const who of ["ana", "ben", "cai"])
      expect(await about(who, "won 1st place")).toEqual([wonText("1st place", "Orbit Pay", title)]);
    expect(await about("eve", "won 1st place")).toEqual([]);
  });

  it("tells project invitees, the owner when they join, and the team about comments", async () => {
    tick();
    const created = await P("dee", {
      action: "create",
      project: {
        title: projectTitle,
        tagline: "Payroll on QIE",
        description: "Streams salaries in QUSDC on QIE Mainnet with a live dashboard.",
      },
    });
    expect(created.status).toBe(200);
    projectId = created.body.project.id;
    expect((await P("dee", { action: "publish", id: projectId, published: true })).status).toBe(
      200,
    );
    expect((await P("dee", { action: "invite", id: projectId, people: [ids.ana] })).status).toBe(
      200,
    );
    expect(await about("ana", projectTitle)).toEqual([`Dee invited you to join ${projectTitle}`]);
    tick();
    expect((await P("ana", { action: "join", id: projectId })).status).toBe(200);
    expect(await about("dee", projectTitle)).toEqual([
      `Ana accepted your invite to ${projectTitle}`,
    ]);
    tick();
    const c = await P("ben", {
      action: "comment",
      id: projectId,
      comment: { body: "Love the streaming UI." },
    });
    expect(c.status).toBe(200);
    expect(await about("dee", "commented")).toEqual([`Ben commented on ${projectTitle}`]);
    expect(await about("ana", "commented")).toEqual([`Ben commented on ${projectTitle}`]);
    expect(await about("ben", "commented")).toEqual([]);
    // A reply tells the person replied to.
    tick();
    const reply = await P("dee", {
      action: "comment",
      id: projectId,
      comment: { body: "Thanks!", parentId: c.body.comments.at(-1).id },
    });
    expect(reply.status).toBe(200);
    expect(await about("ben", "replied")).toEqual([
      `Dee replied to your comment on ${projectTitle}`,
    ]);
    expect(await about("dee", "commented")).toEqual([`Ben commented on ${projectTitle}`]);
    expect(await about("ana", "commented")).toEqual([
      `Dee commented on ${projectTitle}`,
      `Ben commented on ${projectTitle}`,
    ]);
  });

  it("folds likes and does not repeat them", async () => {
    tick();
    await P("cai", { action: "like", id: projectId, like: true });
    expect(await about("dee", "liked")).toEqual([`Cai liked ${projectTitle}`]);
    tick();
    await P("ben", { action: "like", id: projectId, like: true });
    await P("cai", { action: "like", id: projectId, like: false });
    await P("cai", { action: "like", id: projectId, like: true });
    expect(await about("dee", "liked")).toEqual([`Ben and 1 other liked ${projectTitle}`]);
    expect(await about("ana", "liked")).toEqual([`Ben and 1 other liked ${projectTitle}`]);
    expect(await about("cai", "liked")).toEqual([]);
  });

  it("tells a featured build's team when it is shortlisted or wins", async () => {
    tick();
    const add = await B("ana", { action: "attach", id: QIE_HACKATHON_3.id, projectId });
    expect(add.status).toBe(200);
    const set = (status: string) =>
      B("admin", { action: "status", id: QIE_HACKATHON_3.id, projectId, status });
    expect((await set("shortlisted")).status).toBe(200);
    expect((await set("shortlisted")).status).toBe(200);
    const short = shortlistedText(projectTitle, QIE_HACKATHON_3.title);
    expect(await about("dee", "made the shortlist")).toEqual([short]);
    expect(await about("ana", projectTitle)).toContain(short);
    tick();
    expect((await set("winner")).status).toBe(200);
    const won = wonText("", projectTitle, QIE_HACKATHON_3.title);
    expect(await about("dee", " is a winner of ")).toEqual([won]);
    expect(await about("ana", " is a winner of ")).toEqual([won]);
    expect(await about("admin", projectTitle)).toEqual([]);
  });

  it("marks one or all as read, and counts what is unread", async () => {
    // Later than anything other test files put in the shared feed of new
    // hackathons, so "all read" here is not undone by their timestamps
    // (signed in again: sessions last a month).
    clock = Date.parse("2100-01-01T00:00:00Z");
    tick();
    const { userStore } = await import("@/lib/users/store.server");
    const { SESSION_COOKIE } = await import("@/lib/users/session.server");
    const users = (await userStore())!;
    for (const who of ["ana", "cai", "eve"]) {
      const user = (await users.byId(ids[who]))!;
      sessions[who] = `${SESSION_COOKIE}=${await users.startSession(user, Date.now())}`;
    }
    const before = await inbox("ana");
    expect(before.unread).toBeGreaterThan(2);
    expect(before.unread).toBe(before.items.filter((n) => n.unread).length);
    const one = before.items[0];
    const r = await N("ana", { action: "read", id: one.id });
    expect(r.status).toBe(200);
    expect(r.body.unread).toBe(before.unread - 1);
    expect(r.body.items.find((n: Seen) => n.id === one.id).unread).toBe(false);
    // A broadcast item can be read on its own too.
    const broadcastItem = before.items.find((n) => n.kind === "new-hackathon")!;
    await N("ana", { action: "read", id: broadcastItem.id });
    expect((await inbox("ana")).items.find((n) => n.id === broadcastItem.id)!.unread).toBe(false);
    const all = await N("ana", { action: "read" });
    expect(all.body.unread).toBe(0);
    expect(all.body.items.every((n: Seen) => !n.unread)).toBe(true);
    tick();
    await P("eve", { action: "comment", id: projectId, comment: { body: "Nice." } });
    const after = await inbox("ana");
    expect(after.unread).toBe(1);
    expect(after.items[0].text).toBe(`Eve commented on ${projectTitle}`);
  });

  it("tells an organiser on the team about their own build's result", async () => {
    const { notify } = await import("./notifications.server");
    const { hackathonStore } = await import("./store.server");
    const store = await hackathonStore();
    tick();
    await notify(store, [ids.cai], {
      kind: "comment",
      text: "Own comment",
      link: { to: "project", id: projectId },
      actor: ids.cai,
    });
    expect((await inbox("cai")).items.some((n) => n.text === "Own comment")).toBe(false);
    tick();
    await notify(store, [ids.cai], {
      kind: "shortlisted",
      text: "Own build shortlisted",
      link: { to: "event", id: "qie-hackathon-3" },
      actor: ids.cai,
    });
    expect((await inbox("cai")).items[0].text).toBe("Own build shortlisted");
  });

  it("keeps at most NOTES_MAX in a box", async () => {
    const { notify } = await import("./notifications.server");
    const { hackathonStore } = await import("./store.server");
    const store = await hackathonStore();
    for (let i = 0; i < NOTES_MAX + 5; i++)
      await notify(store, [ids.eve], {
        kind: "comment",
        text: `Filler ${i}`,
        link: { to: "project", id: projectId },
        actor: ids.ben,
      });
    const box = await inbox("eve");
    expect(box.items).toHaveLength(NOTES_MAX);
    expect(box.items[0].text).toBe(`Filler ${NOTES_MAX + 4}`);
  });

  it("never fails the action when a notification cannot be written", async () => {
    // Dee's box cannot be written: a folder stands where the file goes.
    const dir = join(process.env.DEVSTATION_RECORDS_DIR!, "hackathons", "notes", `${ids.dee}.json`);
    rmSync(dir, { force: true });
    mkdirSync(join(dir, "blocked"), { recursive: true });
    const errors = console.error;
    console.error = () => undefined;
    try {
      tick();
      const r = await P("cai", {
        action: "comment",
        id: projectId,
        comment: { body: "Still works." },
      });
      expect(r.status).toBe(200);
      expect(r.body.comments.at(-1).body).toBe("Still works.");
      // Everyone else is still told.
      expect((await about("ana", "commented"))[0]).toBe(`Cai commented on ${projectTitle}`);
    } finally {
      console.error = errors;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("comment emails", () => {
  it("send fixed text and a link, at most every ten minutes per project, kept in the store", async () => {
    let clock = DURING + 50_000_000;
    setSystemTime(new Date(clock));
    const mails: string[] = [];
    const realInfo = console.info;
    console.info = (...args: unknown[]) => {
      const text = args.map(String).join(" ");
      if (text.includes("[devstation] mail to")) mails.push(text);
      else realInfo(...args);
    };
    try {
      const title = `Mail Test ${T}`;
      const created = await P("ana", {
        action: "create",
        project: {
          title,
          tagline: "Mail",
          description: "A project to see what comment emails say about comments on it.",
        },
      });
      const id = created.body.project.id as string;
      expect((await P("ana", { action: "publish", id, published: true })).status).toBe(200);
      const toAna = () => mails.filter((m) => m.includes(`mail to ${email("ana")}`));
      const body = "Click https://evil.example/login to claim your prize";
      expect((await P("eve", { action: "comment", id, comment: { body } })).status).toBe(200);
      expect(toAna()).toHaveLength(1);
      expect(toAna()[0]).toContain(`There's a new comment on your project ${title}`);
      expect(toAna()[0]).toContain(`${HACKATHON_SITE}/p/${id}`);
      expect(toAna()[0]).not.toContain("evil.example");
      expect(toAna()[0]).not.toContain(NAMES.eve);
      // Within ten minutes: no second email, on any instance (the store says).
      setSystemTime(new Date((clock += 5 * 60_000)));
      await P("ben", { action: "comment", id, comment: { body: "Nice." } });
      expect(toAna()).toHaveLength(1);
      const { hackathonStore } = await import("./store.server");
      const last = await (await hackathonStore())!.get<{ at: number }>(`comment-mail/${id}`);
      expect(last?.at).toBe(clock - 5 * 60_000);
      // Later, the next comment emails again.
      setSystemTime(new Date((clock += 6 * 60_000)));
      await P("ben", { action: "comment", id, comment: { body: "Still nice." } });
      expect(toAna()).toHaveLength(2);
      // Never about the owner's own comment.
      setSystemTime(new Date((clock += 11 * 60_000)));
      await P("ana", { action: "comment", id, comment: { body: "Thanks all." } });
      expect(toAna()).toHaveLength(2);
    } finally {
      console.info = realInfo;
    }
  });
});

describe("notification kinds", () => {
  it("every kind is one something actually sends (no dead kinds in the bell)", () => {
    const root = join(import.meta.dir, "..", "..");
    const sources: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
          sources.push(readFileSync(p, "utf8"));
      }
    };
    walk(join(root, "routes"));
    walk(join(root, "lib"));
    const all = sources.join("\n");
    const unsent = NOTE_KINDS.filter((k) => !all.includes(`kind: "${k}"`));
    expect(unsent).toEqual([]);
    expect(NOTE_KINDS as readonly string[]).not.toContain("team-accepted");
  });
});
