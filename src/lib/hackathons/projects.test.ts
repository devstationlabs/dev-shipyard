import { beforeAll, describe, expect, it } from "bun:test";

// Projects (a Devpost project, a DoraHacks BUIDL): drafts, publishing,
// teammates, likes, and submitting a project to a hackathon. Also the
// hackathon additions that go with it: looking for teammates, organisers'
// updates, and "my hackathons".

type Handler = (ctx: { request: Request }) => Promise<Response>;
let projects: Record<string, Handler>;
let hacks: Record<string, Handler>;
const sessions: Record<string, string> = {};
const ids: Record<string, string> = {};
const T = Date.now();
const email = (who: string) => `${who}.${T}@example.com`;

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
  process.env.HACKATHON_ORGANISERS = email("host");
  const handlers = (r: unknown) =>
    (r as { options: { server: { handlers: Record<string, Handler> } } }).options.server.handlers;
  projects = handlers((await import("@/routes/api.projects")).Route);
  hacks = handlers((await import("@/routes/api.hackathons")).Route);
  for (const who of ["host", "ana", "ben", "cai"]) await account(who);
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
const P = (who: string | null, body?: unknown, q = "") =>
  call(projects, `/api/projects${q}`, who, body);
const H = (who: string | null, body?: unknown, q = "") =>
  call(hacks, `/api/hackathons${q}`, who, body);

const draft = {
  title: `Orbit Pay ${T}`,
  tagline: "Payroll in QUSDC",
  description: "Streams salaries in QUSDC on QIE with one transaction per payday.",
  builtWith: ["Solidity", "React", "Solidity"],
  repoUrl: "https://github.com/example/orbit",
  images: ["https://example.com/shot.png"],
};

describe("projects", () => {
  let id = "";

  it("needs an account to create", async () => {
    expect((await P(null, { action: "create", project: draft })).status).toBe(401);
  });

  it("creates a draft only its team can see", async () => {
    const r = await P("ana", { action: "create", project: draft });
    expect(r.status).toBe(200);
    id = r.body.project.id;
    expect(id).toMatch(/^p-orbit-pay-/);
    expect(r.body.project.published).toBe(false);
    expect(r.body.project.builtWith).toEqual(["Solidity", "React"]);
    expect((await P("ben", undefined, `?id=${id}`)).status).toBe(404);
    expect((await P(null, undefined, `?id=${id}`)).status).toBe(404);
    const mine = await P("ana", undefined, "?mine=1");
    expect(mine.body.projects.map((p: { id: string }) => p.id)).toContain(id);
  });

  it("refuses links that are not https", async () => {
    const r = await P("ana", {
      action: "update",
      id,
      project: { ...draft, appUrl: "javascript:alert(1)" },
    });
    expect(r.status).toBe(400);
  });

  it("publishes to the gallery, and others can like it once", async () => {
    expect((await P("ben", { action: "publish", id, published: true })).status).toBe(403);
    const r = await P("ana", { action: "publish", id, published: true });
    expect(r.body.project.published).toBe(true);
    const list = await P(null);
    expect(list.body.projects.map((p: { id: string }) => p.id)).toContain(id);
    expect((await P("ana", { action: "like", id, like: true })).status).toBe(409);
    const liked = await P("ben", { action: "like", id, like: true });
    expect(liked.body.project.likeCount).toBe(1);
    expect(liked.body.project.liked).toBe(true);
    await P("ben", { action: "like", id, like: true });
    expect((await P(null, undefined, `?id=${id}`)).body.project.likeCount).toBe(1);
  });

  it("invites a teammate by email, who accepts and can then edit", async () => {
    expect((await P("ben", { action: "update", id, project: draft })).status).toBe(403);
    const inv = await P("ana", { action: "invite", id, people: [email("ben")] });
    expect(inv.status).toBe(200);
    const pending = await P("ben", undefined, "?mine=1");
    expect(pending.body.invites.map((p: { id: string }) => p.id)).toContain(id);
    const joined = await P("ben", { action: "join", id });
    expect(joined.body.project.role).toBe("member");
    const edited = await P("ben", {
      action: "update",
      id,
      project: { ...draft, tagline: "Payroll, streamed" },
    });
    expect(edited.body.project.tagline).toBe("Payroll, streamed");
    // A stranger cannot join uninvited.
    expect((await P("cai", { action: "join", id })).status).toBe(403);
    // Only the owner deletes.
    expect((await P("ben", { action: "delete", id })).status).toBe(403);
  });

  it("is submitted to a hackathon and shows where it was entered", async () => {
    const event = await H("host", {
      action: "create",
      event: {
        kind: "hackathon",
        title: `Project Cup ${T}`,
        host: "Test host",
        startsAt: Date.now() - 1000,
        deadline: Date.now() + 7 * 86400_000,
        published: true,
        prizes: [{ label: "Winner", amount: "10", currency: "QIE", chainId: 1983 }],
      },
    });
    expect(event.status).toBe(200);
    const eventId = event.body.event.id as string;

    // Someone not on the project cannot submit it.
    const contract = `0x${"ab".repeat(20)}`;
    const stranger = await H("cai", {
      action: "submit",
      id: eventId,
      submission: { ...draft, chainId: 1983, contract, projectId: id },
    });
    expect(stranger.status).toBe(403);

    const sub = await H("ana", {
      action: "submit",
      id: eventId,
      submission: { ...draft, chainId: 1983, contract, projectId: id },
    });
    expect(sub.status).toBe(200);
    expect(sub.body.event.mine.projectId).toBe(id);
    const page = await P(null, undefined, `?id=${id}`);
    expect(page.body.entries.map((e: { eventId: string }) => e.eventId)).toContain(eventId);
    expect(page.body.entries[0].phase).toBe("open");

    // "My hackathons" lists it.
    const mine = await H("ana", undefined, "?mine=1");
    expect(mine.body.events.map((e: { id: string }) => e.id)).toContain(eventId);

    // Withdrawing takes it off the project page.
    expect((await H("ana", { action: "withdraw", id: eventId })).status).toBe(200);
    const after = await P(null, undefined, `?id=${id}`);
    expect(after.body.entries).toEqual([]);

    // Looking for teammates: shown on the participants list.
    expect((await H("cai", { action: "seeking", id: eventId, seeking: true })).status).toBe(404);
    await H("cai", { action: "register", id: eventId, registration: {} });
    const seek = await H("cai", {
      action: "seeking",
      id: eventId,
      seeking: true,
      pitch: "Frontend dev, React and viem",
    });
    expect(seek.body.event.mySeeking).toEqual({
      seeking: true,
      pitch: "Frontend dev, React and viem",
    });
    const view = await H(null, undefined, `?id=${eventId}`);
    const cai = view.body.event.participants.find((p: { id: string }) => p.id === ids.cai);
    expect(cai.seeking).toBe(true);
    expect(cai.pitch).toBe("Frontend dev, React and viem");
    expect(JSON.stringify(view.body.event.participants)).not.toContain("@example.com");

    // Changing only the flag keeps the team.
    await H("ana", { action: "register", id: eventId, registration: { team: "Orbit" } });
    await H("ana", { action: "seeking", id: eventId, seeking: false });
    const again = await H("ana", undefined, `?id=${eventId}`);
    expect(again.body.event.myTeam.name).toBe("Orbit");

    // Organisers post updates; nobody else can.
    expect(
      (
        await H("ana", {
          action: "post-update",
          id: eventId,
          update: { title: "Hello", body: "Hi" },
        })
      ).status,
    ).toBe(403);
    const upd = await H("host", {
      action: "post-update",
      id: eventId,
      update: { title: "Judging starts Monday", body: "Demos are 5 minutes each." },
    });
    expect(upd.body.event.updates[0].title).toBe("Judging starts Monday");
    const gone = await H("host", {
      action: "delete-update",
      id: eventId,
      updateId: upd.body.event.updates[0].id,
    });
    expect(gone.body.event.updates).toEqual([]);
  });

  it("is deleted by its owner and leaves the gallery", async () => {
    expect((await P("ana", { action: "delete", id })).status).toBe(200);
    expect((await P(null, undefined, `?id=${id}`)).status).toBe(404);
    const list = await P(null);
    expect(list.body.projects.map((p: { id: string }) => p.id)).not.toContain(id);
    const bens = await P("ben", undefined, "?mine=1");
    expect(bens.body.projects.map((p: { id: string }) => p.id)).not.toContain(id);
  });
});
