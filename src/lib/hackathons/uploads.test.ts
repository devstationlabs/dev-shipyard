import { beforeAll, describe, expect, it } from "bun:test";

// Uploaded images (project-images.server.ts): every upload is indexed under
// its uploader with no cap, counted against a per-account quota, listed on
// the account page, and deleted when the project stops showing it (in its
// screenshots or its Markdown description) or is deleted.

type Handler = (ctx: { request: Request }) => Promise<Response>;
let projects: Record<string, Handler>;
let images: Record<string, Handler>;
const sessions: Record<string, string> = {};
const ids: Record<string, string> = {};
const T = Date.now();
const email = (who: string) => `${who}.uploads.${T}@example.com`;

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
  const handlers = (r: unknown) =>
    (r as { options: { server: { handlers: Record<string, Handler> } } }).options.server.handlers;
  projects = handlers((await import("@/routes/api.projects")).Route);
  images = handlers((await import("@/routes/api.project-images")).Route);
  for (const who of ["ana", "ben", "full"]) await account(who);
});

// A 1x1 PNG.
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Answer = { status: number; body: any };
const P = async (who: string, body?: unknown, q = ""): Promise<Answer> => {
  const res = await projects[body === undefined ? "GET" : "POST"]({
    request: new Request(`https://hackathon.example/api/projects${q}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", cookie: sessions[who] },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  });
  return { status: res.status, body: await res.json() };
};
const upload = async (who: string, project = ""): Promise<Answer> => {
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
  return { status: res.status, body: await res.json() };
};
const served = async (url: string) =>
  (await images.GET({ request: new Request(`https://hackathon.example${url}`) })).status;
const mine = async (who: string, cursor = ""): Promise<Answer> => {
  const res = await images.GET({
    request: new Request(
      `https://hackathon.example/api/project-images?mine=1${cursor ? `&cursor=${cursor}` : ""}`,
      { headers: { cookie: sessions[who] } },
    ),
  });
  return { status: res.status, body: await res.json() };
};
const del = async (who: string, url: string) =>
  (
    await images.DELETE({
      request: new Request(`https://hackathon.example${url}`, {
        method: "DELETE",
        headers: { cookie: sessions[who] },
      }),
    })
  ).status;

const draft = (title: string, description: string) => ({
  title,
  tagline: "Uploads",
  description,
  images: [],
});

describe("the uploader index", () => {
  it("keeps every upload, past any page size, and finds one to forget on any page", async () => {
    const { hackathonStore } = await import("./store.server");
    const { UPLOADS_PAGE, forgetUpload, listUploads, noteUpload, uploadsOf } =
      await import("./project-images.server");
    const store = (await hackathonStore())!;
    const who = `u_index${T}`;
    const n = UPLOADS_PAGE * 2 + 5;
    for (let i = 0; i < n; i++)
      await noteUpload(store, who, { id: `img-index${T}x${i}`, at: i, size: 10, project: "" });
    const all = await uploadsOf(store, who);
    expect(all).toHaveLength(n);
    // Newest first.
    expect(all[0]).toBe(`img-index${T}x${n - 1}`);
    expect(all[n - 1]).toBe(`img-index${T}x0`);
    // One on the oldest page.
    expect(await forgetUpload(store, who, `img-index${T}x3`)).toBe(true);
    expect(await forgetUpload(store, who, `img-index${T}x3`)).toBe(false);
    const page = await listUploads(store, who, 0, 24);
    expect(page.count).toBe(n - 1);
    expect(page.bytes).toBe((n - 1) * 10);
    expect(page.items).toHaveLength(24);
    expect(page.next).toBe(24);
    expect(await uploadsOf(store, who)).not.toContain(`img-index${T}x3`);
  });

  it("reads the list older stores kept", async () => {
    const { hackathonStore } = await import("./store.server");
    const { noteUpload, uploadsOf } = await import("./project-images.server");
    const store = (await hackathonStore())!;
    const who = `u_legacy${T}`;
    await store.update(`images-by/${who}`, () => ({
      ids: ["img-legacyb0000000000000", "img-legacya0000000000000"],
    }));
    await noteUpload(store, who, { id: "img-legacyc0000000000000", at: 1, size: 1, project: "" });
    expect(await uploadsOf(store, who)).toEqual([
      "img-legacyc0000000000000",
      "img-legacyb0000000000000",
      "img-legacya0000000000000",
    ]);
  });

  it("refuses past the quota, in images or in bytes", async () => {
    const { hackathonStore } = await import("./store.server");
    const { UPLOADS_MAX, UPLOAD_BYTES_MAX, noteUpload, forgetUpload } =
      await import("./project-images.server");
    const store = (await hackathonStore())!;
    const big = `u_big${T}`;
    await expect(
      noteUpload(store, big, {
        id: `img-big${T}a`,
        at: 1,
        size: UPLOAD_BYTES_MAX + 1,
        project: "",
      }),
    ).rejects.toThrow("MB of uploaded images");
    const many = `u_many${T}`;
    for (let i = 0; i < UPLOADS_MAX; i++)
      await noteUpload(store, many, { id: `img-many${T}x${i}`, at: i, size: 1, project: "" });
    await expect(
      noteUpload(store, many, { id: `img-many${T}over`, at: 0, size: 1, project: "" }),
    ).rejects.toThrow(`at most ${UPLOADS_MAX} uploaded images`);
    // Deleting one gives its place back.
    await forgetUpload(store, many, `img-many${T}x7`);
    await noteUpload(store, many, { id: `img-many${T}over`, at: 0, size: 1, project: "" });
  });
});

describe("uploads through the API", () => {
  it("an upload over the quota fails and nothing is kept", async () => {
    const { hackathonStore } = await import("./store.server");
    const { UPLOADS_MAX, noteUpload } = await import("./project-images.server");
    const store = (await hackathonStore())!;
    for (let i = 0; i < UPLOADS_MAX; i++)
      await noteUpload(store, ids.full, { id: `img-full${T}x${i}`, at: i, size: 1, project: "" });
    const r = await upload("full");
    expect(r.status).toBe(409);
    expect(r.body.message).toContain("Your uploads");
  });

  it("lists your uploads, newest first, and deleting one takes it off", async () => {
    const a = await upload("ana");
    const b = await upload("ana");
    expect(a.status).toBe(200);
    const list = await mine("ana");
    expect(list.status).toBe(200);
    expect(list.body.uploads.map((u: { url: string }) => u.url)).toEqual([b.body.url, a.body.url]);
    expect(list.body.count).toBe(2);
    expect(list.body.bytes).toBe(PNG.length * 2);
    expect(list.body.max.count).toBeGreaterThan(0);
    // Someone else's list does not show them, and they cannot delete them.
    expect((await mine("ben")).body.uploads).toEqual([]);
    expect(await del("ben", a.body.url)).toBe(403);
    expect(await del("ana", a.body.url)).toBe(200);
    expect(await served(a.body.url)).toBe(404);
    const after = await mine("ana");
    expect(after.body.uploads.map((u: { url: string }) => u.url)).toEqual([b.body.url]);
    expect(after.body.count).toBe(1);
    await del("ana", b.body.url);
  });

  it("deletes images taken out of a project's description, and on delete", async () => {
    const r = await P("ana", { action: "create", project: draft(`Described ${T}`, "") });
    const id = r.body.project.id as string;
    const one = (await upload("ana", id)).body.url as string;
    const two = (await upload("ana", id)).body.url as string;
    const text = (urls: string[]) =>
      `A project with pictures.\n\n${urls.map((u) => `![shot](${u})`).join("\n\n")}`;
    expect(
      (
        await P("ana", {
          action: "update",
          id,
          project: draft(`Described ${T}`, text([one, two])),
        })
      ).status,
    ).toBe(200);
    expect(await served(one)).toBe(200);
    // Taken out of the description: deleted.
    await P("ana", { action: "update", id, project: draft(`Described ${T}`, text([two])) });
    expect(await served(one)).toBe(404);
    expect(await served(two)).toBe(200);
    // Deleting the project deletes the rest.
    expect((await P("ana", { action: "delete", id })).status).toBe(200);
    expect(await served(two)).toBe(404);
    expect((await mine("ana")).body.uploads.map((u: { url: string }) => u.url)).not.toContain(two);
  });

  it("keeps an image the person still shows elsewhere", async () => {
    // Uploaded while creating (no project yet), then used in two projects.
    const shared = (await upload("ben")).body.url as string;
    const text = `Two projects share this picture.\n\n![shared](${shared})`;
    const first = (await P("ben", { action: "create", project: draft(`First ${T}`, text) })).body
      .project.id;
    const second = (await P("ben", { action: "create", project: draft(`Second ${T}`, text) })).body
      .project.id;
    expect((await P("ben", { action: "delete", id: first })).status).toBe(200);
    expect(await served(shared)).toBe(200);
    // Out of the last one too: now it goes.
    await P("ben", {
      action: "update",
      id: second,
      project: draft(`Second ${T}`, "No pictures any more, just words."),
    });
    expect(await served(shared)).toBe(404);
  });

  it("an image someone else uploaded for no project is never deleted by another's edit", async () => {
    const theirs = (await upload("ben")).body.url as string;
    const text = `Borrowed picture.\n\n![x](${theirs})`;
    const id = (await P("ana", { action: "create", project: draft(`Borrow ${T}`, text) })).body
      .project.id;
    await P("ana", {
      action: "update",
      id,
      project: draft(`Borrow ${T}`, "Nothing borrowed now."),
    });
    expect(await served(theirs)).toBe(200);
  });
});
