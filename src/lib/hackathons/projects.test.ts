import { beforeAll, describe, expect, it, setSystemTime } from "bun:test";

// Projects (a Devpost project, a DoraHacks BUIDL): drafts, publishing,
// teammates, likes, and submitting a project to a hackathon. Also the
// hackathon additions that go with it: looking for teammates, organisers'
// updates, and "my hackathons".

type Handler = (ctx: { request: Request }) => Promise<Response>;
let projects: Record<string, Handler>;
let hacks: Record<string, Handler>;
let images: Record<string, Handler>;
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
  images = handlers((await import("@/routes/api.project-images")).Route);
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
    const list = await P(null, undefined, `?q=${encodeURIComponent(draft.title)}`);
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

    expect((await H("ana", { action: "register", id: eventId })).status).toBe(200);
    const sub = await H("ana", {
      action: "submit",
      id: eventId,
      submission: { ...draft, chainId: 1983, contract, projectId: id },
    });
    expect(sub.status).toBe(200);
    expect(sub.body.event.mine.projectId).toBe(id);
    // The team sees where it was entered; others not while it is only submitted.
    const page = await P("ana", undefined, `?id=${id}`);
    expect(page.body.entries.map((e: { eventId: string }) => e.eventId)).toContain(eventId);
    expect(page.body.entries[0].phase).toBe("open");
    expect((await P(null, undefined, `?id=${id}`)).body.entries).toEqual([]);

    // "My hackathons" lists it.
    const mine = await H("ana", undefined, "?mine=1");
    expect(mine.body.events.map((e: { id: string }) => e.id)).toContain(eventId);

    // Withdrawing takes it off the project page.
    expect((await H("ana", { action: "withdraw", id: eventId })).status).toBe(200);
    const after = await P("ana", undefined, `?id=${id}`);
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
    const list = await P(null, undefined, `?q=${encodeURIComponent(draft.title)}`);
    expect(list.body.projects.map((p: { id: string }) => p.id)).not.toContain(id);
    const bens = await P("ben", undefined, "?mine=1");
    expect(bens.body.projects.map((p: { id: string }) => p.id)).not.toContain(id);
  });
});

describe("the gallery", () => {
  const tag = `Galleon${T}`;
  const made: string[] = [];
  const idsOf = (r: { body: { projects: Array<{ id: string }> } }) =>
    r.body.projects.map((p) => p.id);

  it("answers a page at a time, with a cursor for the next", async () => {
    for (const n of [1, 2, 3]) {
      const r = await P("ben", {
        action: "create",
        project: { ...draft, title: `${tag} ${n}`, images: [] },
      });
      made.push(r.body.project.id);
      await P("ben", { action: "publish", id: r.body.project.id, published: true });
    }
    const first = await P(null, undefined, `?sort=newest&q=${tag}&limit=2`);
    expect(first.status).toBe(200);
    expect(first.body.projects).toHaveLength(2);
    expect(first.body.nextCursor).toBeTruthy();
    const second = await P(
      null,
      undefined,
      `?sort=newest&q=${tag}&limit=2&cursor=${first.body.nextCursor}`,
    );
    expect(second.body.projects).toHaveLength(1);
    expect(second.body.nextCursor).toBeNull();
    expect([...idsOf(first), ...idsOf(second)].sort()).toEqual([...made].sort());
    // Searching is on the server: nothing else matches the tag.
    expect(idsOf(await P(null, undefined, `?q=${tag}%203`))).toEqual([made[2]]);
    // The default page size is 24.
    expect((await P(null)).body.projects.length).toBeLessThanOrEqual(24);
  });

  it("never lists a project that is gone or no longer published, and repairs itself", async () => {
    const { hackathonStore } = await import("@/lib/hackathons/store.server");
    const store = (await hackathonStore())!;
    type G = { items: Record<string, { id: string; tagline: string }> };
    const [gone, unpublished, stale] = made;
    // Records changed behind the gallery's back (a gallery write that failed).
    await store.update(`projects/${gone}`, () => ({ deletedAt: Date.now() }));
    await store.update<Record<string, unknown>>(`projects/${unpublished}`, (cur) => ({
      ...cur,
      published: false,
    }));
    await store.update<G>("projects-gallery", (cur) => ({
      items: {
        ...cur!.items,
        [stale]: { ...cur!.items[stale], tagline: "An old tagline" },
      },
    }));
    // Another instance's cache would not know; this one is told to forget.
    const { GALLERY_TTL_MS } = await import("@/lib/hackathons/projects.server");
    setSystemTime(new Date(Date.now() + GALLERY_TTL_MS + 1000));
    try {
      const list = await P(null, undefined, `?q=${tag}`);
      expect(idsOf(list)).toEqual([stale]);
      expect(list.body.projects[0].tagline).toBe(draft.tagline);
      const doc = (await store.get<G>("projects-gallery"))!;
      expect(doc.items[gone]).toBeUndefined();
      expect(doc.items[unpublished]).toBeUndefined();
      expect(doc.items[stale].tagline).toBe(draft.tagline);
      // Someone's own list is checked too.
      expect(idsOf(await P(null, undefined, `?by=${ids.ben}`))).not.toContain(gone);
    } finally {
      setSystemTime();
    }
  });
});

// A 1x1 PNG.
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
const upload = async (who: string | null, project: string, bytes: Uint8Array, name = "a.png") => {
  const form = new FormData();
  form.set("file", new Blob([bytes as unknown as BlobPart]), name);
  form.set("project", project);
  const res = await images.POST({
    request: new Request("https://hackathon.example/api/project-images", {
      method: "POST",
      headers: who ? { cookie: sessions[who] } : {},
      body: form,
    }),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, body: (await res.json()) as any };
};

describe("project comments and images", () => {
  let id = "";

  it("uploads screenshots for the team only, and never SVG", async () => {
    const r = await P("ana", { action: "create", project: { ...draft, images: [] } });
    id = r.body.project.id;
    expect((await upload(null, id, PNG)).status).toBe(401);
    expect((await upload("cai", id, PNG)).status).toBe(403);
    const svg = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    expect((await upload("ana", id, svg, "a.png")).status).toBe(415);
    expect((await upload("ana", id, new Uint8Array(4 * 1024 * 1024))).status).toBe(413);

    const ok = await upload("ana", id, PNG);
    expect(ok.status).toBe(200);
    expect(ok.body.url).toMatch(/^\/api\/project-images\?id=img-/);

    // Served as what it is, and nothing more.
    const res = await images.GET({
      request: new Request(`https://hackathon.example${ok.body.url}`),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);

    // The project keeps it as a screenshot.
    const saved = await P("ana", {
      action: "update",
      id,
      project: { ...draft, images: [ok.body.url, "https://example.com/b.png"] },
    });
    expect(saved.body.project.images[0]).toBe(ok.body.url);
    // Other site paths are not images.
    const bad = await P("ana", {
      action: "update",
      id,
      project: { ...draft, images: ["/api/auth"] },
    });
    expect(bad.status).toBe(400);
  });

  it("keeps an uploaded logo, refuses outside links, and drops it when deleted", async () => {
    const logo = (await upload("ana", id, PNG)).body.url as string;
    const saved = await P("ana", { action: "update", id, project: { ...draft, logo } });
    expect(saved.status).toBe(200);
    expect(saved.body.project.logo).toBe(logo);
    const outside = await P("ana", {
      action: "update",
      id,
      project: { ...draft, logo: "https://example.com/logo.png" },
    });
    expect(outside.status).toBe(400);
    const gone = await images.DELETE({
      request: new Request(`https://hackathon.example${logo}`, {
        method: "DELETE",
        headers: { cookie: sessions.ana },
      }),
    });
    expect(gone.status).toBe(200);
    const page = await P("ana", undefined, `?id=${id}`);
    expect(page.body.project.logo).toBe("");
  });

  it("takes comments once published, with replies", async () => {
    // A draft is private: strangers do not see it, and its team cannot
    // comment until it is published.
    expect((await P("ben", { action: "comment", id, comment: { body: "Nice!" } })).status).toBe(
      404,
    );
    expect((await P("ana", { action: "comment", id, comment: { body: "Note" } })).status).toBe(409);
    await P("ana", { action: "publish", id, published: true });
    expect((await P(null, { action: "comment", id, comment: { body: "Hi" } })).status).toBe(401);
    const c = await P("ben", {
      action: "comment",
      id,
      comment: { body: "How do you handle refunds?" },
    });
    expect(c.status).toBe(200);
    const parentId = c.body.comments[0].id;
    const reply = await P("ana", {
      action: "comment",
      id,
      comment: { body: "Streams stop and the balance returns.", parentId },
    });
    expect(reply.body.comments).toHaveLength(2);
    expect(reply.body.comments[1].parentId).toBe(parentId);
    // No replies to replies.
    const deep = await P("cai", {
      action: "comment",
      id,
      comment: { body: "And?", parentId: reply.body.comments[1].id },
    });
    expect(deep.status).toBe(400);
    const page = await P(null, undefined, `?id=${id}`);
    expect(page.body.comments.map((x: { body: string }) => x.body)).toEqual([
      "How do you handle refunds?",
      "Streams stop and the balance returns.",
    ]);
  });

  it("lets the author or the owner remove a comment, nobody else", async () => {
    const list = (await P(null, undefined, `?id=${id}`)).body.comments;
    const [parent, reply] = list;
    expect((await P("cai", { action: "delete-comment", id, commentId: parent.id })).status).toBe(
      403,
    );
    // The parent has a reply: it stays, emptied.
    const r1 = await P("ben", { action: "delete-comment", id, commentId: parent.id });
    expect(r1.body.comments).toHaveLength(2);
    expect(r1.body.comments[0]).toMatchObject({ deleted: true, body: "" });
    // The owner removes the reply; the emptied parent goes with it.
    const r2 = await P("ana", { action: "delete-comment", id, commentId: reply.id });
    expect(r2.body.comments).toEqual([]);
  });
});

describe("project details", () => {
  it("keeps handles as bare names, whatever form they are typed in", async () => {
    const { projectInputSchema } = await import("./projects");
    const ok = projectInputSchema.parse({
      title: "Handles",
      projectX: "https://x.com/orbitpay",
      contact: { name: "Ana", telegram: "@ana_builds", discord: "ana.dev", x: "twitter.com/ana_c" },
    });
    expect(ok.projectX).toBe("orbitpay");
    expect(ok.contact).toEqual({
      name: "Ana",
      telegram: "ana_builds",
      discord: "ana.dev",
      x: "ana_c",
    });
    // Nothing that could become a link somewhere else.
    expect(
      projectInputSchema.safeParse({ title: "Bad", projectX: "javascript:alert(1)" }).success,
    ).toBe(false);
    expect(
      projectInputSchema.safeParse({ title: "Bad", contact: { telegram: "evil.com/x" } }).success,
    ).toBe(false);
  });

  it("plays YouTube and Vimeo links, and nothing else", async () => {
    const { videoEmbed } = await import("./projects");
    const yt = "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0";
    expect(videoEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(yt);
    expect(videoEmbed("https://youtu.be/dQw4w9WgXcQ?t=10")).toBe(yt);
    expect(videoEmbed("https://youtube.com/shorts/dQw4w9WgXcQ")).toBe(yt);
    expect(videoEmbed("https://m.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(yt);
    const vimeo = "https://player.vimeo.com/video/123456789?dnt=1";
    expect(videoEmbed("https://vimeo.com/123456789")).toBe(vimeo);
    // The player's own address, and channel, group and showcase links.
    expect(videoEmbed("https://player.vimeo.com/video/123456789")).toBe(vimeo);
    expect(videoEmbed("https://player.vimeo.com/video/123456789?autoplay=1")).toBe(vimeo);
    expect(videoEmbed("https://vimeo.com/channels/staffpicks/123456789")).toBe(vimeo);
    expect(videoEmbed("https://vimeo.com/groups/motion/videos/123456789")).toBe(vimeo);
    expect(videoEmbed("https://vimeo.com/showcase/42/video/123456789")).toBe(vimeo);
    // An unlisted video keeps its hash, in either form.
    const unlisted = "https://player.vimeo.com/video/123456789?h=abc123def0&dnt=1";
    expect(videoEmbed("https://vimeo.com/123456789/abc123def0")).toBe(unlisted);
    expect(videoEmbed("https://player.vimeo.com/video/123456789?h=abc123def0")).toBe(unlisted);
    expect(videoEmbed("https://player.vimeo.com/video/123456789?h=<x>")).toBe(vimeo);
    expect(videoEmbed("https://vimeo.com/channels/staffpicks")).toBeNull();
    expect(videoEmbed("https://player.vimeo.com/123456789")).toBeNull();
    expect(videoEmbed("http://youtube.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(videoEmbed("https://evil.example/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(videoEmbed("https://youtube.com/watch?v=<script>")).toBeNull();
  });

  it("shows feedback to the team only", async () => {
    const r = await P("ana", {
      action: "create",
      project: { ...draft, feedback: "The faucet was slow." },
    });
    const id = r.body.project.id;
    expect(r.body.project.feedback).toBe("The faucet was slow.");
    await P("ana", { action: "publish", id, published: true });
    expect((await P(null, undefined, `?id=${id}`)).body.project.feedback).toBe("");
    expect((await P("cai", undefined, `?id=${id}`)).body.project.feedback).toBe("");
  });
});
