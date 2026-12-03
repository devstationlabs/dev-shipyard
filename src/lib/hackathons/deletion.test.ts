import { afterAll, beforeAll, describe, expect, it, setSystemTime } from "bun:test";
import { QIE_HACKATHON_3 } from "./featured";

// Deleting things: an uploaded screenshot (its uploader or the project's
// team), and a whole account (account-deletion.server.ts says what goes and
// what stays).

type Handler = (ctx: { request: Request }) => Promise<Response>;
let auth: Record<string, Handler>;
let projects: Record<string, Handler>;
let hacks: Record<string, Handler>;
let images: Record<string, Handler>;
let builds: Record<string, Handler>;
const sessions: Record<string, string> = {};
const ids: Record<string, string> = {};
const T = Date.now();
const email = (who: string) => `${who}.del.${T}@example.com`;
const PASSWORD = "a long test passphrase";
// During QIE Hackathon 3.0's submission window, so builds can be added.
const DURING = Date.parse("2026-11-15T12:00:00Z");
const DAY = 86400_000;

async function account(name: string) {
  const { userStore, newUserId } = await import("@/lib/users/store.server");
  const { SESSION_COOKIE } = await import("@/lib/users/session.server");
  const { emptyProfile } = await import("@/lib/users/model");
  const { hashPassword } = await import("@/lib/users/password.server");
  const users = (await userStore())!;
  const now = Date.now();
  const user = await users.create({
    id: newUserId(),
    email: email(name),
    emailVerified: true,
    name,
    passwordHash: await hashPassword(PASSWORD),
    createdAt: now,
    updatedAt: now,
    profile: emptyProfile(),
    sessionEpoch: 1,
  });
  sessions[name] = `${SESSION_COOKIE}=${await users.startSession(user, now)}`;
  ids[name] = user.id;
}

const realInfo = console.info;
beforeAll(async () => {
  // These tests run in 3.0's submission window, from before QIE closed it.
  QIE_HACKATHON_3.closed = false;
  setSystemTime(new Date(DURING));
  // Mail is logged, not sent, in tests: keep it out of the output.
  console.info = (...args: unknown[]) => {
    if (!String(args[0]).includes("[devstation] mail to")) realInfo(...args);
  };
  process.env.SESSION_SECRET ??= "test-secret-for-hackathon-tests-0000000000000";
  process.env.HACKATHON_ORGANISERS = email("host");
  const handlers = (r: unknown) =>
    (r as { options: { server: { handlers: Record<string, Handler> } } }).options.server.handlers;
  auth = handlers((await import("@/routes/api.auth")).Route);
  projects = handlers((await import("@/routes/api.projects")).Route);
  hacks = handlers((await import("@/routes/api.hackathons")).Route);
  images = handlers((await import("@/routes/api.project-images")).Route);
  builds = handlers((await import("@/routes/api.featured-builds")).Route);
  for (const who of ["host", "ana", "ben", "cai"]) await account(who);
});

afterAll(() => {
  QIE_HACKATHON_3.closed = true;
  setSystemTime();
  console.info = realInfo;
});

let ip = 0;
const call = async (
  h: Record<string, Handler>,
  path: string,
  who: string | null,
  body?: unknown,
  method = body === undefined ? "GET" : "POST",
) => {
  const res = await h[method]({
    request: new Request(`https://hackathon.example${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `10.77.0.${++ip % 250}`,
        ...(who ? { cookie: sessions[who] } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
};
const A = (who: string | null, body?: unknown, q = "") => call(auth, `/api/auth${q}`, who, body);
const P = (who: string | null, body?: unknown, q = "") =>
  call(projects, `/api/projects${q}`, who, body);
const H = (who: string | null, body?: unknown, q = "") =>
  call(hacks, `/api/hackathons${q}`, who, body);
const B = (who: string | null, body: unknown) => call(builds, "/api/featured-builds", who, body);
const del = (who: string | null, id: string, viaQuery = false) =>
  viaQuery
    ? call(images, `/api/project-images?id=${id}`, who, undefined, "DELETE")
    : call(images, "/api/project-images", who, { id }, "DELETE");
const imageStatus = async (url: string) =>
  (await images.GET({ request: new Request(`https://hackathon.example${url}`) })).status;
const idOf = (url: string) => url.split("id=")[1];

// A 1x1 PNG.
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
async function upload(who: string, project = ""): Promise<string> {
  const form = new FormData();
  form.set("file", new Blob([PNG as unknown as BlobPart]), "a.png");
  if (project) form.set("project", project);
  const res = await images.POST({
    request: new Request("https://hackathon.example/api/project-images", {
      method: "POST",
      headers: { cookie: sessions[who] },
      body: form,
    }),
  });
  const body = (await res.json()) as { url: string };
  expect(res.status).toBe(200);
  return body.url;
}

const draft = (title: string, images: string[] = []) => ({
  title,
  tagline: "Built on QIE",
  description: "A working product on QIE Mainnet, with a live app and a repository.",
  repoUrl: "https://github.com/example/build",
  images,
});
async function project(who: string, title: string, publish = true): Promise<string> {
  const r = await P(who, { action: "create", project: draft(title) });
  expect(r.status).toBe(200);
  if (publish) await P(who, { action: "publish", id: r.body.project.id, published: true });
  return r.body.project.id as string;
}

describe("deleting an uploaded image", () => {
  let pid = "";

  it("lets the uploader delete it, not a stranger; it is 404 afterwards", async () => {
    pid = await project("ben", `Ledger ${T}`);
    const url = await upload("ben", pid);
    await P("ben", { action: "update", id: pid, project: draft(`Ledger ${T}`, [url]) });
    expect(await imageStatus(url)).toBe(200);

    expect((await del(null, idOf(url))).status).toBe(401);
    expect((await del("cai", idOf(url))).status).toBe(403);
    expect(await imageStatus(url)).toBe(200);

    const ok = await del("ben", idOf(url));
    expect(ok.status).toBe(200);
    expect(await imageStatus(url)).toBe(404);
    // Taken off the project too, and gone for good.
    expect((await P("ben", undefined, `?id=${pid}`)).body.project.images).toEqual([]);
    expect((await del("ben", idOf(url))).status).toBe(404);
    expect((await del("ben", "img-nonsense")).status).toBe(404);
  });

  it("lets the project's team delete one uploaded for it (?id= works too)", async () => {
    const url = await upload("ben", pid);
    await P("ben", { action: "invite", id: pid, people: [email("cai")] });
    await P("cai", { action: "join", id: pid });
    expect((await del("cai", idOf(url), true)).status).toBe(200);
    expect(await imageStatus(url)).toBe(404);
    await P("cai", { action: "leave", id: pid });
  });

  it("deletes a screenshot taken off the project when it is saved", async () => {
    const keep = await upload("ben", pid);
    const drop = await upload("ben", pid);
    await P("ben", { action: "update", id: pid, project: draft(`Ledger ${T}`, [keep, drop]) });
    const r = await P("ben", { action: "update", id: pid, project: draft(`Ledger ${T}`, [keep]) });
    expect(r.status).toBe(200);
    expect(await imageStatus(drop)).toBe(404);
    expect(await imageStatus(keep)).toBe(200);
  });

  it("deletes the project's screenshots with the project, but not someone else's", async () => {
    // Cai's image, uploaded for no project, pasted into Ben's: Ben may not
    // delete it, so deleting the project leaves it.
    const theirs = await upload("cai");
    const own = await upload("ben", pid);
    await P("ben", { action: "update", id: pid, project: draft(`Ledger ${T}`, [own, theirs]) });
    expect((await P("ben", { action: "delete", id: pid })).status).toBe(200);
    expect(await imageStatus(own)).toBe(404);
    expect(await imageStatus(theirs)).toBe(200);
  });
});

describe("deleting an account", () => {
  let anaOwned = "";
  let benP = "";
  let anaOnBen = "";
  let anaOwnImage = "";
  let early = ""; // deadline passes before the deletion: the entry stays
  let late = ""; // still open: the entry goes
  let hostRequest = "";
  const WALLET = `0x${"ab".repeat(20)}`;
  const contract = (n: number) => `0x${String(n).repeat(40).slice(0, 40)}`;

  it("sets the scene", async () => {
    // Ana owns a published project with a screenshot, added to the featured
    // hackathon's builds.
    anaOwned = await project("ana", `Ana Swap ${T}`);
    anaOwnImage = await upload("ana", anaOwned);
    await P("ana", {
      action: "update",
      id: anaOwned,
      project: draft(`Ana Swap ${T}`, [anaOwnImage]),
    });
    const attach = await B("ana", {
      action: "attach",
      id: QIE_HACKATHON_3.id,
      projectId: anaOwned,
    });
    expect(attach.status).toBe(200);

    // Ana is on Ben's project, uploaded a screenshot to it, and commented.
    benP = await project("ben", `Ben Vault ${T}`);
    await P("ben", { action: "invite", id: benP, people: [email("ana")] });
    await P("ana", { action: "join", id: benP });
    anaOnBen = await upload("ana", benP);
    const benImage = await upload("ben", benP);
    await P("ana", {
      action: "update",
      id: benP,
      project: draft(`Ben Vault ${T}`, [benImage, anaOnBen]),
    });
    expect(
      (await P("ana", { action: "comment", id: benP, comment: { body: "Shipped the UI." } }))
        .status,
    ).toBe(200);

    // Two hosted events: Ana enters both; Ben invites her to his team in the
    // second.
    const event = async (title: string, deadline: number) => {
      const r = await H("host", {
        action: "create",
        event: {
          kind: "hackathon",
          title,
          host: "Test host",
          startsAt: DURING - 1000,
          deadline,
          published: true,
          prizes: [{ label: "Winner", amount: "10", currency: "QIE", chainId: 1983 }],
        },
      });
      expect(r.status).toBe(200);
      return r.body.event.id as string;
    };
    early = await event(`Early Cup ${T}`, DURING + DAY);
    late = await event(`Late Cup ${T}`, DURING + 10 * DAY);
    for (const [id, n] of [
      [early, 3],
      [late, 4],
    ] as const) {
      expect((await H("ana", { action: "register", id })).status).toBe(200);
      const r = await H("ana", {
        action: "submit",
        id,
        submission: {
          title: `Ana entry ${n}`,
          description: "Lending on QIE with QUSDC collateral and a liquidation bot.",
          chainId: 1983,
          contract: contract(n),
          projectId: anaOwned,
        },
      });
      expect(r.status).toBe(200);
    }
    await H("ana", { action: "seeking", id: early, seeking: true, pitch: "Ana, React dev" });
    const reg = await H("ben", {
      action: "register",
      id: late,
      registration: { team: "Ben's team", invite: [email("ana")] },
    });
    expect(reg.status).toBe(200);

    // A linked wallet and an application to host, which holds her email.
    const { userStore } = await import("@/lib/users/store.server");
    await (await userStore())!.linkWallet(ids.ana, WALLET, Date.now());
    const { hackathonStore } = await import("./store.server");
    const { submitRequest } = await import("./hosting.server");
    hostRequest = (
      await submitRequest(
        (await hackathonStore())!,
        { id: ids.ana, email: email("ana"), name: "ana" },
        {
          organisation: "Ana Labs",
          website: "",
          role: "",
          eventName: "Ana Jam",
          kind: "hackathon",
          startsOn: "",
          endsOn: "",
          prizePool: "100 QIE",
          description: "A weekend jam for QIE builders, with mentors and prizes.",
          contactEmail: email("ana"),
        } as never,
        Date.now(),
      )
    ).id;
  });

  it("refuses without DELETE typed, or with the wrong password", async () => {
    expect(
      (await A("ana", { action: "delete-account", password: PASSWORD, confirm: "delete" })).status,
    ).toBe(400);
    const wrong = await A("ana", {
      action: "delete-account",
      password: "not the password",
      confirm: "DELETE",
    });
    expect(wrong.status).toBe(401);
    expect(
      (await A(null, { action: "delete-account", password: PASSWORD, confirm: "DELETE" })).status,
    ).toBe(401);
    // Still there.
    expect((await A("ana")).body.user.email).toBe(email("ana"));
  });

  it("refuses while the person is the only organiser of a published event", async () => {
    const r = await A("host", { action: "delete-account", password: PASSWORD, confirm: "DELETE" });
    expect(r.status).toBe(409);
    expect(r.body.error).toContain("only organiser");
    expect((await A("host")).body.user).not.toBeNull();
  });

  it("deletes the account and signs it out", async () => {
    // The first event's deadline has passed: Ana's entry there is judged.
    setSystemTime(new Date(DURING + 2 * DAY));
    const r = await A("ana", { action: "delete-account", password: PASSWORD, confirm: "DELETE" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, deleted: true });
    expect(r.headers.get("set-cookie")).toContain("Max-Age=0");

    // The old session no longer works.
    expect((await A("ana")).body.user).toBeNull();
    expect((await A("ana", { action: "profile", profile: { name: "Ana again" } })).status).toBe(
      401,
    );
    expect((await P("ana", undefined, "?mine=1")).status).toBe(401);
    // Nobody can see the profile, and nothing personal is left in the record.
    expect((await A(null, undefined, `?user=${ids.ana}`)).status).toBe(404);
    const { docStore } = await import("@/lib/records/doc-store.server");
    const raw = await (await docStore("users"))!.get<Record<string, unknown>>(`user/${ids.ana}`);
    expect(Object.keys(raw!).sort()).toEqual(["deletedAt", "id"]);
    // The wallet is free for another account.
    const { userStore } = await import("@/lib/users/store.server");
    expect(await (await userStore())!.byWallet(WALLET)).toBeNull();
    // The host application no longer holds her email or name.
    const { hackathonStore } = await import("./store.server");
    const { listRequests } = await import("./hosting.server");
    const hack = (await hackathonStore())!;
    const req = await hack.get<Record<string, unknown>>(`hosts/request/${hostRequest}`);
    expect(JSON.stringify(req)).not.toContain(email("ana"));
    expect(req).not.toHaveProperty("name");
    expect((await listRequests(hack)).some((x) => x.id === hostRequest)).toBe(false);
    // Signing in fails like for any unknown address.
    expect(
      (await A(null, { action: "login", email: email("ana"), password: PASSWORD })).status,
    ).toBe(401);
  });

  it("frees the email to register again", async () => {
    const r = await A(null, {
      action: "register",
      name: "Ana",
      email: email("ana"),
      password: PASSWORD,
      acceptTerms: true,
    });
    expect(r.status).toBe(200);
    expect(r.body.needsVerification).toBe(true);
  });

  it("deletes owned projects and their images, and the featured build", async () => {
    expect((await P(null, undefined, `?id=${anaOwned}`)).status).toBe(404);
    expect(await imageStatus(anaOwnImage)).toBe(404);
    const { hackathonStore } = await import("./store.server");
    const { buildStatusOf } = await import("./featured-builds.server");
    expect(await buildStatusOf((await hackathonStore())!, QIE_HACKATHON_3.id, anaOwned)).toBe(null);
  });

  it("takes the person off other teams, with their images; the rest of the project stays", async () => {
    const p = (await P("ben", undefined, `?id=${benP}`)).body.project;
    expect(p.members).not.toContain(ids.ana);
    expect(p.invited).not.toContain(ids.ana);
    expect(p.images).toHaveLength(1);
    expect(p.images).not.toContain(anaOnBen);
    expect(await imageStatus(anaOnBen)).toBe(404);
    expect(await imageStatus(p.images[0])).toBe(200);
    // Ana's comment stays; its author resolves to nobody ("Deleted user").
    const comments = (await P(null, undefined, `?id=${benP}`)).body.comments;
    expect(comments.map((c: { by: string }) => c.by)).toEqual([ids.ana]);
  });

  it("removes an open entry and keeps a judged one, anonymised", async () => {
    const { hackathonStore, readEntries } = await import("./store.server");
    const store = (await hackathonStore())!;
    // Still open: the entry is gone, and Ben's invitation to her with it.
    const lateEntries = await readEntries(store, late);
    expect(lateEntries[ids.ana]).toBeUndefined();
    expect(lateEntries[ids.ben].team.invited).not.toContain(ids.ana);
    // After the deadline: the submission stays for the judges, without the
    // pitch or "looking for teammates".
    const kept = (await readEntries(store, early))[ids.ana];
    expect(kept.submission?.title).toBe("Ana entry 3");
    expect(kept.pitch).toBeUndefined();
    expect(kept.seeking).toBe(false);
    // The organiser still sees it.
    const view = await H("host", undefined, `?id=${early}`);
    expect(view.body.event.submissions.map((s: { title: string }) => s.title)).toEqual([
      "Ana entry 3",
    ]);
  });
});

describe("a deletion that runs out of time", () => {
  it("stops after a chunk of events, keeps what it did, and carries on when asked again", async () => {
    const { hackathonStore, readEntries } = await import("./store.server");
    const { DeletionPaused, deleteAccountData } = await import("./account-deletion.server");
    const store = (await hackathonStore())!;
    const events: string[] = [];
    for (let i = 0; i < 10; i++) {
      const r = await H("host", {
        action: "create",
        event: {
          kind: "hackathon",
          title: `Slow Cup ${i} ${T}`,
          host: "Test host",
          startsAt: Date.now() - 1000,
          deadline: Date.now() + 30 * DAY,
          published: true,
        },
      });
      expect(r.status).toBe(200);
      events.push(r.body.event.id);
    }
    const registered = events.slice(0, 9);
    for (const id of registered)
      expect((await H("cai", { action: "register", id })).status).toBe(200);
    // Only invited (so not in Cai's list of events): found by the scan.
    const invited = events[9];
    const reg = await H("ben", {
      action: "register",
      id: invited,
      registration: { team: "Ben's slow team", invite: [email("cai")] },
    });
    expect(reg.status).toBe(200);
    expect((await readEntries(store, invited))[ids.ben].team.invited).toContain(ids.cai);

    // A clock that moves a second each look: time for one chunk, no more.
    let t = 0;
    const clock = () => (t += 1000);
    await expect(
      deleteAccountData(store, ids.cai, Date.now(), { budgetMs: 1500, clock }),
    ).rejects.toBeInstanceOf(DeletionPaused);
    const progress = await store.get<{ done: string[] }>(`account-deletion/${ids.cai}`);
    expect(progress?.done).toHaveLength(8);
    const left: string[] = [];
    for (const id of registered) if ((await readEntries(store, id))[ids.cai]) left.push(id);
    expect(left).toHaveLength(1);

    // Asked again: it carries on from there and finishes.
    await deleteAccountData(store, ids.cai, Date.now());
    for (const id of registered) expect((await readEntries(store, id))[ids.cai]).toBeUndefined();
    expect((await readEntries(store, invited))[ids.ben].team.invited).not.toContain(ids.cai);
    expect((await store.get<{ done: string[] }>(`account-deletion/${ids.cai}`))?.done).toEqual([]);
  });
});
