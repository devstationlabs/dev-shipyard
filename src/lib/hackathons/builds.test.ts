import { afterAll, beforeAll, describe, expect, it, setSystemTime } from "bun:test";
import { QIE_HACKATHON_3 } from "./featured";
import { checkAttach, takesBuilds } from "./featured-builds";
import { RuleError } from "./model";
import type { Project } from "./projects";

// Builds: what people built for a hackathon. Hosted events keep entries
// private until their organisers make them public; the featured QIE event
// lists DevStation projects their teams add, private until DevStation's
// admins make them public.

type Handler = (ctx: { request: Request }) => Promise<Response>;
let builds: Record<string, Handler>;
let projects: Record<string, Handler>;
let hacks: Record<string, Handler>;
const sessions: Record<string, string> = {};
const ids: Record<string, string> = {};
const T = Date.now();
const email = (who: string) => `${who}.builds.${T}@example.com`;
// During QIE Hackathon 3.0's submission window.
const DURING = Date.parse("2026-11-15T12:00:00Z");
const EVENT = QIE_HACKATHON_3.id;

async function account(name: string) {
  const { userStore, newUserId } = await import("@/lib/users/store.server");
  const { SESSION_COOKIE } = await import("@/lib/users/session.server");
  const { emptyProfile } = await import("@/lib/users/model");
  const users = (await userStore())!;
  const now = Date.now();
  const user = await users.create({
    id: newUserId(),
    email: email(name),
    emailVerified: true,
    name,
    passwordHash: "x",
    createdAt: now,
    updatedAt: now,
    profile: emptyProfile(),
    sessionEpoch: 1,
  });
  sessions[name] = `${SESSION_COOKIE}=${await users.startSession(user, now)}`;
  ids[name] = user.id;
}

beforeAll(async () => {
  // These tests run in 3.0's submission window, from before QIE closed it.
  QIE_HACKATHON_3.closed = false;
  setSystemTime(new Date(DURING));
  process.env.SESSION_SECRET ??= "test-secret-for-hackathon-tests-0000000000000";
  process.env.HACKATHON_ORGANISERS = email("admin");
  const handlers = (r: unknown) =>
    (r as { options: { server: { handlers: Record<string, Handler> } } }).options.server.handlers;
  builds = handlers((await import("@/routes/api.featured-builds")).Route);
  projects = handlers((await import("@/routes/api.projects")).Route);
  hacks = handlers((await import("@/routes/api.hackathons")).Route);
  for (const who of ["admin", "ana", "ben", "cai", "dee"]) await account(who);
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
// Every test file shares one in-memory store, and others (notifications)
// attach their own projects to the featured event, so this file looks only at
// the builds of projects it made, whatever order the files run in.
const ownProjects = new Set<string>();
const B = async (who: string | null, body?: unknown) => {
  const r = await call(
    builds,
    body === undefined ? `/api/featured-builds?id=${EVENT}` : "/api/featured-builds",
    who,
    body,
  );
  if (Array.isArray(r.body?.builds)) {
    const all = r.body.builds as Array<{ projectId?: string; id?: string }>;
    const own = all.filter((b) => ownProjects.has(b.projectId ?? b.id ?? ""));
    if (typeof r.body.count === "number") r.body.count -= all.length - own.length;
    r.body.builds = own;
  }
  return r;
};
const P = (who: string | null, body?: unknown, q = "") =>
  call(projects, `/api/projects${q}`, who, body);
const H = (who: string | null, body?: unknown, q = "") =>
  call(hacks, `/api/hackathons${q}`, who, body);
const titles = (list: Array<{ title: string }>) => list.map((b) => b.title).sort();

async function project(who: string, title: string, publish = true): Promise<string> {
  const r = await P(who, {
    action: "create",
    project: {
      title,
      tagline: "Built for QIE",
      description: "A working product on QIE Mainnet, with a live app and a repository.",
      repoUrl: "https://github.com/example/build",
    },
  });
  expect(r.status).toBe(200);
  ownProjects.add(r.body.project.id as string);
  if (publish)
    expect(
      (await P(who, { action: "publish", id: r.body.project.id, published: true })).status,
    ).toBe(200);
  return r.body.project.id as string;
}

describe("hosted events: the organisers decide who sees the builds", () => {
  let id = "";
  const contract = (n: number) => `0x${String(n).repeat(40).slice(0, 40)}`;

  it("keeps entries private after the deadline until made public", async () => {
    const now = Date.now();
    const created = await H("admin", {
      action: "create",
      event: {
        kind: "hackathon",
        title: `Builds Cup ${T}`,
        host: "Test host",
        startsAt: now - 1000,
        deadline: now + 86400_000,
        published: true,
        prizes: [{ label: "Winner", amount: "10", currency: "QIE", chainId: 1983 }],
      },
    });
    expect(created.status).toBe(200);
    id = created.body.event.id;
    expect(created.body.event.entriesPublic).toBe(false);
    for (const [who, n] of [
      ["ana", 1],
      ["ben", 2],
    ] as const) {
      expect((await H(who, { action: "register", id })).status).toBe(200);
      const r = await H(who, {
        action: "submit",
        id,
        submission: {
          title: `${who} build`,
          description: "Lending on QIE with QUSDC collateral and a liquidation bot.",
          chainId: 1983,
          contract: contract(n),
        },
      });
      expect(r.status).toBe(200);
    }
    // After the deadline: still private.
    setSystemTime(new Date(DURING + 2 * 86400_000));
    try {
      const anon = await H(null, undefined, `?id=${id}`);
      expect(anon.body.event.phase).toBe("judging");
      expect(anon.body.event.submissions).toEqual([]);
      // Not even how many, while the builds are private.
      expect(anon.body.event.entryCount).toBeNull();
      expect(titles((await H("ana", undefined, `?id=${id}`)).body.event.submissions)).toEqual([
        "ana build",
      ]);
      expect((await H("admin", undefined, `?id=${id}`)).body.event.submissions).toHaveLength(2);
      const gallery = await H(null, undefined, "?projects=1");
      expect(gallery.body.projects.some((p: { eventId: string }) => p.eventId === id)).toBe(false);
    } finally {
      setSystemTime(new Date(DURING));
    }
  });

  it("only the organisers toggle it", async () => {
    expect((await H(null, { action: "entries-visibility", id, public: true })).status).toBe(401);
    const builder = await H("ana", { action: "entries-visibility", id, public: true });
    expect(builder.status).toBe(403);
    expect((await H("cai", undefined, `?id=${id}`)).body.event.submissions).toEqual([]);
  });

  it("made public, everyone sees the shortlisted entries; private again, they go", async () => {
    const r = await H("admin", { action: "entries-visibility", id, public: true });
    expect(r.status).toBe(200);
    expect(r.body.event.entriesPublic).toBe(true);
    // Only submitted so far: nothing for the public yet, but the team still
    // sees its own.
    expect((await H(null, undefined, `?id=${id}`)).body.event.submissions).toEqual([]);
    expect(titles((await H("ana", undefined, `?id=${id}`)).body.event.submissions)).toEqual([
      "ana build",
    ]);
    const back = await H("admin", { action: "entries-visibility", id, public: false });
    expect(back.body.event.entriesPublic).toBe(false);
    expect((await H("cai", undefined, `?id=${id}`)).body.event.submissions).toEqual([]);
  });

  it("each build has a status; only the organisers shortlist", async () => {
    const mine = (await H("ana", undefined, `?id=${id}`)).body.event.mine;
    expect(mine.status).toBe("submitted");
    const shortlist = { submissionId: mine.id, status: "shortlisted" };
    // A builder cannot shortlist their own build.
    expect((await H("ana", { action: "status", id, status: shortlist })).status).toBe(403);
    expect((await H("cai", { action: "status", id, status: shortlist })).status).toBe(403);
    const winner = await H("admin", {
      action: "status",
      id,
      status: { ...shortlist, status: "winner" },
    });
    expect(winner.status).toBe(400);
    const r = await H("admin", { action: "status", id, status: shortlist });
    expect(r.status).toBe(200);
    // The team sees it on the event and in "my hackathons".
    expect((await H("ana", undefined, `?id=${id}`)).body.event.mine.status).toBe("shortlisted");
    const myList = await H("ana", undefined, "?mine=1");
    expect(myList.body.events.find((e: { id: string }) => e.id === id).myStatus).toBe(
      "shortlisted",
    );
    // Capped at the newest MINE_MAX; `more` says whether any were left out.
    expect(myList.body.more).toBe(false);
    // In public, only shortlisted builds show, with their status.
    await H("admin", { action: "entries-visibility", id, public: true });
    const subs = (await H(null, undefined, `?id=${id}`)).body.event.submissions as Array<{
      title: string;
      status: string;
    }>;
    expect(subs.map((s) => [s.title, s.status])).toEqual([["ana build", "shortlisted"]]);
    // Organisers still see every build.
    expect((await H("admin", undefined, `?id=${id}`)).body.event.submissions).toHaveLength(2);
    await H("admin", { action: "entries-visibility", id, public: false });
  });

  it("withdrawing clears the build's status; a new entry starts as submitted", async () => {
    const { hackathonStore, readEvent } = await import("./store.server");
    const store = (await hackathonStore())!;
    const before = (await H("ana", undefined, `?id=${id}`)).body.event.mine;
    expect(before.status).toBe("shortlisted");
    // Public, it is in the projects list; withdrawn, it leaves at once.
    await H("admin", { action: "entries-visibility", id, public: true });
    const listed = async () =>
      ((await H(null, undefined, "?projects=1")).body.projects as Array<{ id: string }>).some(
        (p) => p.id === before.id,
      );
    expect(await listed()).toBe(true);
    expect((await H("ana", { action: "withdraw", id })).status).toBe(200);
    expect(await listed()).toBe(false);
    await H("admin", { action: "entries-visibility", id, public: false });
    expect((await readEvent(store, id))?.statuses?.[before.id]).toBeUndefined();
    const again = await H("ana", {
      action: "submit",
      id,
      submission: {
        title: "ana build again",
        description: "Lending on QIE with QUSDC collateral and a liquidation bot.",
        chainId: 1983,
        contract: contract(1),
      },
    });
    expect(again.status).toBe(200);
    expect((await H("ana", undefined, `?id=${id}`)).body.event.mine.status).toBe("submitted");
    // Made public, it is not shown as shortlisted.
    await H("admin", { action: "entries-visibility", id, public: true });
    expect((await H(null, undefined, `?id=${id}`)).body.event.submissions).toEqual([]);
    await H("admin", { action: "entries-visibility", id, public: false });
  });
});

describe("hosted events: entries without a contract", () => {
  it("are taken where the organisers made the contract optional, and the default asks for one", async () => {
    const now = Date.now();
    const make = async (title: string, requireContract?: boolean) => {
      const r = await H("admin", {
        action: "create",
        event: {
          kind: "hackathon",
          title,
          host: "Test host",
          startsAt: now - 1000,
          deadline: now + 86400_000,
          published: true,
          ...(requireContract === undefined ? {} : { requireContract }),
        },
      });
      expect(r.status).toBe(200);
      return r.body.event as { id: string; requireContract: boolean };
    };
    const strict = await make(`Strict Cup ${T}`);
    const loose = await make(`Loose Cup ${T}`, false);
    expect(strict.requireContract).toBe(true);
    expect(loose.requireContract).toBe(false);
    const entry = {
      title: "No contract build",
      description: "An off-chain indexer and dashboard for QIE validators.",
      chainId: 1983,
      contract: "",
      repoUrl: "https://github.com/example/indexer",
    };
    for (const e of [strict, loose])
      expect((await H("ben", { action: "register", id: e.id })).status).toBe(200);
    const refused = await H("ben", { action: "submit", id: strict.id, submission: entry });
    expect(refused.status).toBe(400);
    expect(refused.body.message).toContain("contract");
    const taken = await H("ben", { action: "submit", id: loose.id, submission: entry });
    expect(taken.status).toBe(200);
    expect(taken.body.event.mine.contract).toBe("");
    // Judges have nothing to check on chain for it.
    const sub = taken.body.event.mine.id;
    expect((await H("admin", undefined, `?id=${loose.id}&proof=${sub}`)).status).toBe(404);
  });
});

describe("featured event: builds", () => {
  let anaP = "";
  let draftP = "";
  let benP = "";

  it("takes builds only while submissions are open (up to the organiser's deadline)", () => {
    expect(takesBuilds(QIE_HACKATHON_3, DURING)).toBe(true);
    expect(takesBuilds(QIE_HACKATHON_3, Date.parse("2026-11-30T22:00:00Z"))).toBe(true);
    // Judging: after the deadline, before winners are announced.
    expect(takesBuilds(QIE_HACKATHON_3, Date.parse("2026-12-01T00:00:00Z"))).toBe(false);
    expect(takesBuilds(QIE_HACKATHON_3, Date.parse("2026-12-03T12:00:00Z"))).toBe(false);
    expect(takesBuilds(QIE_HACKATHON_3, Date.parse("2026-07-01T12:00:00Z"))).toBe(false);
    expect(takesBuilds(QIE_HACKATHON_3, Date.parse("2026-12-20T12:00:00Z"))).toBe(false);
    const p = {
      owner: "u_a",
      members: [],
      published: true,
    } as unknown as Project;
    expect(() =>
      checkAttach(QIE_HACKATHON_3, p, "u_a", Date.parse("2026-12-20T12:00:00Z")),
    ).toThrow("closed for submissions");
    expect(() =>
      checkAttach(QIE_HACKATHON_3, p, "u_a", Date.parse("2026-12-02T12:00:00Z")),
    ).toThrow("closed for submissions");
    expect(() =>
      checkAttach(QIE_HACKATHON_3, p, "u_a", Date.parse("2026-07-01T12:00:00Z")),
    ).toThrow("not taking builds yet");
    expect(() => checkAttach(QIE_HACKATHON_3, p, "u_b", DURING)).toThrow(RuleError);
  });

  it("only the project's team attaches it, and only once published", async () => {
    anaP = await project("ana", `Ana Pay ${T}`);
    draftP = await project("ana", `Ana Draft ${T}`, false);
    benP = await project("ben", `Ben Swap ${T}`);
    expect((await B(null, { action: "attach", id: EVENT, projectId: anaP })).status).toBe(401);
    expect((await B("cai", { action: "attach", id: EVENT, projectId: anaP })).status).toBe(403);
    const draft = await B("ana", { action: "attach", id: EVENT, projectId: draftP });
    expect(draft.status).toBe(409);
    expect(draft.body.message).toContain("Publish");
    expect(
      (await B("ana", { action: "attach", id: "no-such-event", projectId: anaP })).status,
    ).toBe(404);

    const r = await B("ana", { action: "attach", id: EVENT, projectId: anaP });
    expect(r.status).toBe(200);
    expect(r.body.buildsPublic).toBe(false);
    expect(titles(r.body.mine)).toEqual([`Ana Pay ${T}`]);
    // The project page lists the event for the team; a build only submitted,
    // in private builds, is not shown to anyone else.
    const page = await P("ana", undefined, `?id=${anaP}`);
    expect(page.body.entries.map((e: { eventId: string }) => e.eventId)).toContain(EVENT);
    expect(page.body.entries.find((e: { eventId: string }) => e.eventId === EVENT).phase).toBe(
      "open",
    );
    expect(page.body.project.submissions.map((s: { eventId: string }) => s.eventId)).toContain(
      EVENT,
    );
    const stranger = await P("cai", undefined, `?id=${anaP}`);
    expect(stranger.body.entries).toEqual([]);
    expect(stranger.body.project.submissions).toEqual([]);

    // A teammate attaches too.
    await P("ben", { action: "invite", id: benP, people: [email("dee")] });
    await P("dee", { action: "join", id: benP });
    expect((await B("dee", { action: "attach", id: EVENT, projectId: benP })).status).toBe(200);
  });

  it("is private by default: builders see their own, others an empty list", async () => {
    const anon = await B(null);
    expect(anon.status).toBe(200);
    expect(anon.body).toMatchObject({ buildsPublic: false, admin: false, builds: [], mine: [] });
    // The public does not even learn how many builds there are.
    expect(anon.body.count).toBeNull();
    expect((await B("admin")).body.count).toBe(2);
    const ana = await B("ana");
    expect(ana.body.builds).toEqual([]);
    expect(titles(ana.body.mine)).toEqual([`Ana Pay ${T}`]);
    expect(titles((await B("ben")).body.mine)).toEqual([`Ben Swap ${T}`]);
    expect(titles((await B("dee")).body.mine)).toEqual([`Ben Swap ${T}`]);
    expect((await B("cai")).body.mine).toEqual([]);
    // Admins see them all.
    const admin = await B("admin");
    expect(admin.body.admin).toBe(true);
    expect(titles(admin.body.builds)).toEqual([`Ana Pay ${T}`, `Ben Swap ${T}`].sort());
  });

  it("only admins make them public", async () => {
    expect((await B("ana", { action: "visibility", id: EVENT, public: true })).status).toBe(403);
    expect((await B(null)).body.builds).toEqual([]);
    const r = await B("admin", { action: "visibility", id: EVENT, public: true });
    expect(r.status).toBe(200);
    expect(r.body.buildsPublic).toBe(true);
    // Public, but nothing is shortlisted yet: a build only submitted stays
    // off the public list.
    expect((await B(null)).body.builds).toEqual([]);
    // Each card links to its project.
    const admin = await B("admin");
    expect(admin.body.builds.every((b: { projectId: string }) => b.projectId)).toBe(true);
  });

  it("each build has a status; only admins change it", async () => {
    const statusOf = (list: Array<{ id: string; status: string }>, pid: string) =>
      list.find((b) => b.id === pid)?.status;
    expect(statusOf((await B("ana")).body.mine, anaP)).toBe("submitted");
    const shortlist = { action: "status", id: EVENT, projectId: anaP, status: "shortlisted" };
    // A builder cannot shortlist their own build.
    expect((await B("ana", shortlist)).status).toBe(403);
    expect((await B("cai", shortlist)).status).toBe(403);
    expect((await B("admin", { ...shortlist, projectId: draftP })).status).toBe(404);
    const r = await B("admin", shortlist);
    expect(r.status).toBe(200);
    expect(statusOf(r.body.builds, anaP)).toBe("shortlisted");
    // Public builds show their status.
    expect(statusOf((await B(null)).body.builds, anaP)).toBe("shortlisted");
    expect(statusOf((await B(null)).body.builds, benP)).toBeUndefined();
    await B("admin", { ...shortlist, status: "winner" });
    // The team sees it on the project page and on "my projects"; others do not.
    const page = await P("ana", undefined, `?id=${anaP}`);
    expect(page.body.entries.find((e: { eventId: string }) => e.eventId === EVENT).status).toBe(
      "winner",
    );
    const anon = await P(null, undefined, `?id=${anaP}`);
    expect(anon.body.entries.find((e: { eventId: string }) => e.eventId === EVENT).status).toBe(
      null,
    );
    const mine = await P("ana", undefined, "?mine=1");
    expect(mine.body.projects.find((p: { id: string }) => p.id === anaP).statuses[EVENT]).toBe(
      "winner",
    );
    // Back to submitted.
    await B("admin", { ...shortlist, status: "submitted" });
    expect(statusOf((await B("ana")).body.mine, anaP)).toBe("submitted");
  });

  it("drafts and deleted projects never show", async () => {
    // Unpublished after it was added.
    await P("ben", { action: "publish", id: benP, published: false });
    expect(titles((await B("admin")).body.builds)).toEqual([`Ana Pay ${T}`]);
    await P("ben", { action: "publish", id: benP, published: true });
    expect((await B("admin")).body.builds).toHaveLength(2);
    // Deleted: the tombstone is skipped.
    expect((await P("ben", { action: "delete", id: benP })).status).toBe(200);
    expect(titles((await B("admin")).body.builds)).toEqual([`Ana Pay ${T}`]);
    expect((await B("admin")).body.count).toBe(1);
  });

  it("detaching takes it off, and only the team can", async () => {
    expect((await B("cai", { action: "detach", id: EVENT, projectId: anaP })).status).toBe(403);
    const r = await B("ana", { action: "detach", id: EVENT, projectId: anaP });
    expect(r.status).toBe(200);
    expect(r.body.builds).toEqual([]);
    expect(r.body.mine).toEqual([]);
    const page = await P(null, undefined, `?id=${anaP}`);
    expect(page.body.entries.map((e: { eventId: string }) => e.eventId)).not.toContain(EVENT);
    // Private again: hidden from everyone but admins.
    await B("ana", { action: "attach", id: EVENT, projectId: anaP });
    await B("admin", { action: "visibility", id: EVENT, public: false });
    expect((await B(null)).body.builds).toEqual([]);
    expect(titles((await B("ana")).body.mine)).toEqual([`Ana Pay ${T}`]);
  });

  it("refuses to attach after the organiser's deadline, while judging; detaching still works", async () => {
    // After the submission deadline (30 Nov), before winners are announced.
    setSystemTime(new Date("2026-12-02T12:00:00Z"));
    try {
      await B("ana", { action: "detach", id: EVENT, projectId: anaP });
      const r = await B("ana", { action: "attach", id: EVENT, projectId: anaP });
      expect(r.status).toBe(409);
      expect(r.body.message).toContain("closed for submissions");
      // Admins cannot add one either.
      expect((await B("admin", { action: "attach", id: EVENT, projectId: anaP })).status).not.toBe(
        200,
      );
      expect((await B("ana")).body.mine).toEqual([]);
    } finally {
      setSystemTime(new Date(DURING));
    }
    // Back in the window: it can be added again, and removed at any time.
    expect((await B("ana", { action: "attach", id: EVENT, projectId: anaP })).status).toBe(200);
    setSystemTime(new Date("2026-12-02T12:00:00Z"));
    try {
      expect((await B("ana", { action: "detach", id: EVENT, projectId: anaP })).status).toBe(200);
    } finally {
      setSystemTime(new Date(DURING));
    }
    expect((await B("ana", { action: "attach", id: EVENT, projectId: anaP })).status).toBe(200);
  });

  it("refuses to attach once the event has ended", async () => {
    // Within the sessions' lifetime (30 days), after winners are announced.
    setSystemTime(new Date("2026-12-12T12:00:00Z"));
    try {
      const r = await B("ana", { action: "attach", id: EVENT, projectId: anaP });
      expect(r.status).toBe(409);
      // Detaching still works.
      expect((await B("ana", { action: "detach", id: EVENT, projectId: anaP })).status).toBe(200);
    } finally {
      setSystemTime(new Date(DURING));
    }
  });
});

describe("project pages show a stranger only the builds that are public", () => {
  let event = "";
  let page = "";
  const events = (r: { body: { entries: Array<{ eventId: string }> } }) =>
    r.body.entries.map((e) => e.eventId);
  const count = async (who: string | null) =>
    (await P(who, undefined, `?by=${ids.ana}`)).body.projects.find(
      (p: { id: string }) => p.id === page,
    )?.hackathons;

  it("a submitted-only entry is the team's alone", async () => {
    page = await project("ana", `Ana Ledger ${T}`);
    const now = Date.now();
    const created = await H("admin", {
      action: "create",
      event: {
        kind: "hackathon",
        title: `Private Cup ${T}`,
        host: "Test host",
        startsAt: now - 1000,
        deadline: now + 86400_000,
        published: true,
        prizes: [{ label: "Winner", amount: "10", currency: "QIE", chainId: 1983 }],
      },
    });
    event = created.body.event.id;
    expect((await H("ana", { action: "register", id: event })).status).toBe(200);
    const r = await H("ana", {
      action: "submit",
      id: event,
      submission: {
        title: "Ana Ledger",
        description: "A ledger for QIE payroll, with exports for accountants.",
        chainId: 1983,
        contract: `0x${"7".repeat(40)}`,
        projectId: page,
      },
    });
    expect(r.status).toBe(200);
    // The team sees the entry and its status.
    const team = await P("ana", undefined, `?id=${page}`);
    expect(events(team)).toContain(event);
    expect(team.body.entries.find((e: { eventId: string }) => e.eventId === event).status).toBe(
      "submitted",
    );
    // Nobody else learns it was entered, nor the event's name.
    for (const who of [null, "cai"]) {
      const view = await P(who, undefined, `?id=${page}`);
      expect(events(view)).not.toContain(event);
      expect(view.body.project.submissions).toEqual([]);
      expect(JSON.stringify(view.body)).not.toContain(`Private Cup ${T}`);
    }
    expect(await count(null)).toBe(0);
  });

  it("shortlisted but builds private: still hidden", async () => {
    const mine = (await H("ana", undefined, `?id=${event}`)).body.event.mine;
    const r = await H("admin", {
      action: "status",
      id: event,
      status: { submissionId: mine.id, status: "shortlisted" },
    });
    expect(r.status).toBe(200);
    expect(events(await P("cai", undefined, `?id=${page}`))).not.toContain(event);
    expect(await count("cai")).toBe(0);
  });

  it("shortlisted and public: shown, without its status", async () => {
    await H("admin", { action: "entries-visibility", id: event, public: true });
    const view = await P("cai", undefined, `?id=${page}`);
    expect(events(view)).toEqual([event]);
    expect(view.body.entries[0].status).toBeNull();
    expect(view.body.project.submissions.map((s: { eventId: string }) => s.eventId)).toEqual([
      event,
    ]);
    expect(await count(null)).toBe(1);
    // Private again: gone again; the team still sees it.
    await H("admin", { action: "entries-visibility", id: event, public: false });
    expect(events(await P(null, undefined, `?id=${page}`))).toEqual([]);
    expect(await count(null)).toBe(0);
    expect(events(await P("ana", undefined, `?id=${page}`))).toEqual([event]);
  });

  it("featured builds: only shortlisted or winning builds, once public", async () => {
    expect((await B("ana", { action: "attach", id: EVENT, projectId: page })).status).toBe(200);
    await B("admin", { action: "visibility", id: EVENT, public: true });
    // Public builds, but this one is only submitted.
    expect(events(await P("cai", undefined, `?id=${page}`))).not.toContain(EVENT);
    expect(events(await P("ana", undefined, `?id=${page}`))).toContain(EVENT);
    await B("admin", { action: "status", id: EVENT, projectId: page, status: "shortlisted" });
    expect(events(await P("cai", undefined, `?id=${page}`))).toContain(EVENT);
    expect(await count(null)).toBe(1);
    await B("admin", { action: "visibility", id: EVENT, public: false });
    expect(events(await P("cai", undefined, `?id=${page}`))).not.toContain(EVENT);
    expect(await count(null)).toBe(0);
    await B("ana", { action: "detach", id: EVENT, projectId: page });
  });
});

describe("QIE Hackathon 4: prizes only to a KYC-verified QIE ID", () => {
  const H4 = "qie-hackathon-4";
  const OPEN = Date.parse("2027-02-01T12:00:00Z");
  const WALLET = "0x172083f7f31f82e4b57ba8acf9822c72bb35b174";
  const B4 = (who: string | null, body?: unknown) =>
    call(
      builds,
      body === undefined ? `/api/featured-builds?id=${H4}` : "/api/featured-builds",
      who,
      body,
    );
  let pid4 = "";
  // QIE's KYC service, faked: only kyc.qie is verified; lapsed.qie stops
  // passing once `lapsed` is set.
  let lapsed = false;
  let calls: string[] = [];

  beforeAll(async () => {
    const { setKycCheck } = await import("@/lib/qie/kyc.server");
    setKycCheck(async (raw) => {
      calls.push(raw);
      const name = raw.trim().toLowerCase();
      if (name === "kyc.qie" || (name === "lapsed.qie" && !lapsed))
        return { ok: true, qieId: name, address: WALLET };
      return { ok: false, message: `${name} has not completed KYC with QIE.` };
    });
    setSystemTime(new Date(OPEN));
    // Months after the other tests: fresh sessions for a builder, a stranger
    // and an admin.
    for (const who of ["cai4", "dee4", "admin4"]) await account(who);
    process.env.HACKATHON_ORGANISERS = `${email("admin")},${email("admin4")}`;
    pid4 = await project("cai4", `H4 build ${T}`);
  });

  afterAll(async () => {
    const { setKycCheck } = await import("@/lib/qie/kyc.server");
    setKycCheck(null);
    process.env.HACKATHON_ORGANISERS = email("admin");
    setSystemTime(new Date(DURING));
  });

  it("does not take builds before 15 January 2027", async () => {
    setSystemTime(new Date("2027-01-10T12:00:00Z"));
    const r = await B4("cai4", {
      action: "attach",
      id: H4,
      projectId: pid4,
      payoutQieId: "kyc.qie",
    });
    expect(r.status).toBe(409);
    setSystemTime(new Date(OPEN));
  });

  it("refuses a build with no payout QIE ID, a wallet address, or a name without KYC", async () => {
    for (const payoutQieId of [undefined, "", WALLET, "nokyc.qie"]) {
      const r = await B4("cai4", { action: "attach", id: H4, projectId: pid4, payoutQieId });
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(r.status).toBeLessThan(500);
    }
    expect((await B4("cai4")).body.mine).toEqual([]);
  });

  it("adds it with a verified QIE ID, shown to the team and admins only", async () => {
    calls = [];
    const r = await B4("cai4", {
      action: "attach",
      id: H4,
      projectId: pid4,
      payoutQieId: " KYC.qie ",
    });
    expect(r.status).toBe(200);
    expect(calls).toEqual(["KYC.qie"]);
    expect(r.body.mine[0].payout).toMatchObject({ qieId: "kyc.qie", address: WALLET });
    const admin = await B4("admin4");
    expect(admin.body.builds[0].payout.qieId).toBe("kyc.qie");
    // Public once shortlisted, but never with where the prize goes.
    expect((await B4("admin4", { action: "visibility", id: H4, public: true })).status).toBe(200);
    expect(
      (await B4("admin4", { action: "status", id: H4, projectId: pid4, status: "shortlisted" }))
        .status,
    ).toBe(200);
    const pub = await B4(null);
    expect(pub.body.builds).toHaveLength(1);
    expect(pub.body.builds[0].payout).toBeUndefined();
    const other = await B4("dee4");
    expect(other.body.builds[0].payout).toBeUndefined();
  });

  it("lets only the team change it, and only to another verified QIE ID", async () => {
    const body = { action: "payout-id", id: H4, projectId: pid4, payoutQieId: "lapsed.qie" };
    expect((await B4("dee4", body)).status).toBe(403);
    expect((await B4("cai4", { ...body, payoutQieId: "nokyc.qie" })).status).toBe(422);
    const ok = await B4("cai4", body);
    expect(ok.status).toBe(200);
    expect(ok.body.mine[0].payout.qieId).toBe("lapsed.qie");
  });

  it("re-checks KYC before a build can win", async () => {
    lapsed = true;
    const refused = await B4("admin4", {
      action: "status",
      id: H4,
      projectId: pid4,
      status: "winner",
    });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain("lapsed.qie");
    expect(
      (await B4("cai4", { action: "payout-id", id: H4, projectId: pid4, payoutQieId: "kyc.qie" }))
        .status,
    ).toBe(200);
    const won = await B4("admin4", { action: "status", id: H4, projectId: pid4, status: "winner" });
    expect(won.status).toBe(200);
    // A winner's payout QIE ID is fixed.
    expect(
      (await B4("cai4", { action: "payout-id", id: H4, projectId: pid4, payoutQieId: "kyc.qie" }))
        .status,
    ).toBe(409);
  });

  it("never records or sends a payout itself", async () => {
    const r = await B4("admin4", { action: "payout", id: H4, projectId: pid4 });
    expect(r.status).toBe(400);
  });
});
