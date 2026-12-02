import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { NoteBox } from "./notifications";
import {
  createTeam,
  declineTeam,
  editTeam,
  eventRegistrationFromTeam,
  inviteToTeam,
  joinTeam,
  leaveStandingTeam,
  removeFromTeam,
  setTeamRole,
  teamInputSchema,
  viewTeam,
  type StandingTeam,
} from "./teams";

// Standing teams (teams.ts): creating one, unique names per owner, its logo,
// inviting (with a role each), joining, declining, leaving and removing;
// roles; who may do what and see what; registering for a hosted hackathon as
// a team; and what deleting an account does to teams.

type Handler = (ctx: { request: Request }) => Promise<Response>;
let auth: Record<string, Handler>;
let teams: Record<string, Handler>;
let hacks: Record<string, Handler>;
let images: Record<string, Handler>;
const sessions: Record<string, string> = {};
const ids: Record<string, string> = {};
const T = Date.now();
const email = (who: string) => `${who}.teams.${T}@example.com`;
const PASSWORD = "a long test passphrase";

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
    name: name[0].toUpperCase() + name.slice(1),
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
  console.info = (...args: unknown[]) => {
    if (!String(args[0]).includes("[devstation] mail to")) realInfo(...args);
  };
  process.env.SESSION_SECRET ??= "test-secret-for-hackathon-tests-0000000000000";
  process.env.HACKATHON_ORGANISERS = email("host");
  const handlers = (r: unknown) =>
    (r as { options: { server: { handlers: Record<string, Handler> } } }).options.server.handlers;
  auth = handlers((await import("@/routes/api.auth")).Route);
  teams = handlers((await import("@/routes/api.teams")).Route);
  hacks = handlers((await import("@/routes/api.hackathons")).Route);
  images = handlers((await import("@/routes/api.project-images")).Route);
  for (const who of ["host", "ana", "ben", "cai", "dan", "zed"]) await account(who);
});
afterAll(() => {
  console.info = realInfo;
});

let ip = 0;
const call = async (
  h: Record<string, Handler>,
  path: string,
  who: string | null,
  body?: unknown,
) => {
  const method = body === undefined ? "GET" : "POST";
  const res = await h[method]({
    request: new Request(`https://hackathon.example${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `10.88.0.${++ip % 250}`,
        ...(who ? { cookie: sessions[who] } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, body: (await res.json()) as any };
};
const Tm = (who: string | null, body?: unknown, q = "") => call(teams, `/api/teams${q}`, who, body);
const H = (who: string | null, body?: unknown, q = "") =>
  call(hacks, `/api/hackathons${q}`, who, body);
const A = (who: string | null, body?: unknown) => call(auth, "/api/auth", who, body);

async function notesOf(who: string): Promise<NoteBox | null> {
  const { hackathonStore } = await import("./store.server");
  return (await hackathonStore())!.get<NoteBox>(`notes/${ids[who]}`);
}
/** The team as stored (roles and all), whatever anyone may see. */
async function stored(id: string): Promise<StandingTeam> {
  const { hackathonStore } = await import("./store.server");
  return (await (await hackathonStore())!.get<StandingTeam>(`teams/${id}`))!;
}

// A 1x1 PNG, uploaded as a team logo is: with no project.
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
async function uploadLogo(who: string): Promise<string> {
  const form = new FormData();
  form.set("file", new Blob([PNG as unknown as BlobPart]), "logo.png");
  const res = await images.POST({
    request: new Request("https://hackathon.example/api/project-images", {
      method: "POST",
      headers: { cookie: sessions[who], "x-forwarded-for": `10.89.0.${++ip % 250}` },
      body: form,
    }),
  });
  const body = (await res.json()) as { url: string };
  expect(res.status).toBe(200);
  return body.url;
}
const imageStatus = async (url: string) =>
  (await images.GET({ request: new Request(`https://hackathon.example${url}`) })).status;

const LOGO = "/api/project-images?id=img-abcdefghijklmnop";

describe("the rules", () => {
  it("names are 2 to 40 characters; colour and bio have defaults", () => {
    expect(teamInputSchema.safeParse({ name: "A" }).success).toBe(false);
    expect(teamInputSchema.safeParse({ name: "x".repeat(41) }).success).toBe(false);
    expect(teamInputSchema.parse({ name: "  Orbit  " })).toEqual({
      name: "Orbit",
      bio: "",
      color: "orange",
    });
    expect(teamInputSchema.safeParse({ name: "Orbit", color: "plaid" }).success).toBe(false);
  });

  it("registering as a team names the event team and invites everyone else on it", () => {
    let t = createTeam(teamInputSchema.parse({ name: "Orbit" }), "u_owner1", "t-orbit-aaaa", 1);
    t = inviteToTeam(
      t,
      "u_owner1",
      [
        { id: "u_mem1", role: "Developer" },
        { id: "u_mem2", role: "Designer" },
        { id: "u_pending", role: "Marketing" },
      ],
      2,
    );
    t = joinTeam(t, "u_mem1", 3);
    t = joinTeam(t, "u_mem2", 3);
    // Pending invitations to the team are not carried over.
    expect(eventRegistrationFromTeam(t, "u_owner1")).toEqual({
      team: "Orbit",
      invite: ["u_mem1", "u_mem2"],
    });
    // A member registering invites the owner and the others.
    expect(eventRegistrationFromTeam(t, "u_mem1").invite).toEqual(["u_owner1", "u_mem2"]);
    // Strangers see no invitations.
    expect(viewTeam(t, "u_stranger").invited).toEqual([]);
    expect(viewTeam(t, null).emails).toEqual({});
  });
});

describe("logos", () => {
  it("takes only an image uploaded here, or nothing", () => {
    expect(teamInputSchema.parse({ name: "Orbit", logo: LOGO }).logo).toBe(LOGO);
    expect(teamInputSchema.parse({ name: "Orbit", logo: "" }).logo).toBe("");
    for (const outside of [
      "https://evil.example/logo.png",
      "http://hackathon.example/api/project-images?id=img-abcdefghijklmnop",
      "https://hackathon.example/api/project-images?id=img-abcdefghijklmnop",
      "/api/project-images?id=img-abc",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
    ])
      expect(teamInputSchema.safeParse({ name: "Orbit", logo: outside }).success).toBe(false);
  });

  it("is kept when a change leaves it out, and cleared by an empty one", () => {
    const t = createTeam(teamInputSchema.parse({ name: "Orbit", logo: LOGO }), "u_o", "t-o-1", 1);
    expect(t.logo).toBe(LOGO);
    expect(viewTeam(t, null).logo).toBe(LOGO);
    const kept = editTeam(t, "u_o", teamInputSchema.parse({ name: "Orbit Two" }), 2);
    expect(kept.logo).toBe(LOGO);
    const cleared = editTeam(kept, "u_o", teamInputSchema.parse({ name: "Orbit", logo: "" }), 3);
    expect(cleared.logo).toBe("");
    expect(createTeam(teamInputSchema.parse({ name: "Plain" }), "u_o", "t-p-1", 1).logo).toBe("");
  });
});

describe("roles", () => {
  const base = () => createTeam(teamInputSchema.parse({ name: "Orbit" }), "u_own", "t-r-1", 1);

  it("are required on invite, up to 40 characters", () => {
    for (const role of ["", "   ", "x".repeat(41)])
      expect(() => inviteToTeam(base(), "u_own", [{ id: "u_a", role }], 2)).toThrow();
    const t = inviteToTeam(base(), "u_own", [{ id: "u_a", role: " Smart  contract engineer " }], 2);
    expect(t.roles).toEqual({ u_own: "Lead", u_a: "Smart contract engineer" });
  });

  it("carry over on join and go on remove, leave and decline", () => {
    let t = inviteToTeam(
      base(),
      "u_own",
      [
        { id: "u_a", role: "Designer" },
        { id: "u_b", role: "Frontend" },
        { id: "u_c", role: "Community" },
      ],
      2,
    );
    t = joinTeam(t, "u_a", 3);
    t = joinTeam(t, "u_b", 3);
    expect(t.roles).toMatchObject({ u_a: "Designer", u_b: "Frontend", u_c: "Community" });
    expect(Object.keys(declineTeam(t, "u_c", 4).roles!)).not.toContain("u_c");
    expect(Object.keys(leaveStandingTeam(t, "u_a", 4).roles!)).not.toContain("u_a");
    expect(Object.keys(removeFromTeam(t, "u_own", "u_b", 4).roles!)).not.toContain("u_b");
    expect(Object.keys(removeFromTeam(t, "u_own", "u_c", 4).roles!)).not.toContain("u_c");
  });

  it("are changed by the owner only, for anyone on the team or invited", () => {
    let t = inviteToTeam(base(), "u_own", [{ id: "u_a", role: "Designer" }], 2);
    t = inviteToTeam(t, "u_own", [{ id: "u_b", role: "Product" }], 2);
    t = joinTeam(t, "u_a", 3);
    expect(setTeamRole(t, "u_own", "u_a", "Frontend", 4).roles!.u_a).toBe("Frontend");
    expect(setTeamRole(t, "u_own", "u_b", "Marketing", 4).roles!.u_b).toBe("Marketing");
    expect(setTeamRole(t, "u_own", "u_own", "Founder", 4).roles!.u_own).toBe("Founder");
    expect(() => setTeamRole(t, "u_a", "u_a", "Lead", 4)).toThrow("Only the team's owner");
    expect(() => setTeamRole(t, "u_own", "u_nobody", "Lead", 4)).toThrow("not on this team");
    expect(() => setTeamRole(t, "u_own", "u_a", "", 4)).toThrow();
  });

  it("of invitations are hidden from strangers; members' are public", () => {
    let t = inviteToTeam(
      base(),
      "u_own",
      [
        { id: "u_a", role: "Designer" },
        { id: "u_b", role: "Secret project role" },
      ],
      2,
    );
    t = joinTeam(t, "u_a", 3);
    for (const viewer of [null, "u_stranger"]) {
      const v = viewTeam(t, viewer);
      expect(v.roles).toEqual({ u_own: "Lead", u_a: "Designer" });
      expect(JSON.stringify(v)).not.toContain("Secret project role");
    }
    // The invitee sees their own; the team sees everyone's.
    expect(viewTeam(t, "u_b").roles).toEqual({
      u_own: "Lead",
      u_a: "Designer",
      u_b: "Secret project role",
    });
    expect(viewTeam(t, "u_a").roles.u_b).toBe("Secret project role");
  });

  it("teams made before roles and logos still work", () => {
    const legacy = {
      id: "t-old-1",
      name: "Old Crew",
      bio: "",
      color: "teal",
      owner: "u_own",
      members: ["u_a"],
      invited: ["u_b"],
      createdAt: 1,
      updatedAt: 1,
    } as StandingTeam;
    const v = viewTeam(legacy, "u_own");
    expect(v.logo).toBe("");
    expect(v.roles).toEqual({ u_own: "Lead", u_a: "Member", u_b: "Member" });
    const joined = joinTeam(legacy, "u_b", 2);
    expect(viewTeam(joined, null).roles.u_b).toBe("Member");
    expect(leaveStandingTeam(joined, "u_a", 3).roles).toBeUndefined();
    const invited = inviteToTeam(legacy, "u_own", [{ id: "u_c", role: "Designer" }], 2);
    expect(invited.roles).toEqual({ u_c: "Designer" });
    expect(setTeamRole(legacy, "u_own", "u_a", "Frontend", 2).roles).toEqual({ u_a: "Frontend" });
    expect(eventRegistrationFromTeam(legacy, "u_own")).toEqual({
      team: "Old Crew",
      invite: ["u_a"],
    });
  });
});

describe("/api/teams", () => {
  let orbit = "";

  it("creates a team for the signed-in account only", async () => {
    expect((await Tm(null, { action: "create", team: { name: "Orbit" } })).status).toBe(401);
    expect((await Tm("ana", { action: "create", team: { name: "O" } })).status).toBe(400);
    const r = await Tm("ana", {
      action: "create",
      team: { name: "Orbit", bio: "Payments on QIE", color: "violet" },
    });
    expect(r.status).toBe(200);
    expect(r.body.team).toMatchObject({
      name: "Orbit",
      bio: "Payments on QIE",
      color: "violet",
      logo: "",
      owner: ids.ana,
      members: [],
      roles: { [ids.ana]: "Lead" },
      role: "owner",
    });
    orbit = r.body.team.id;
    expect(orbit).toMatch(/^t-orbit-[a-z0-9]+$/);
  });

  it("keeps names unique per owner, whatever the case; other owners may reuse one", async () => {
    const again = await Tm("ana", { action: "create", team: { name: "  orbit " } });
    expect(again.status).toBe(409);
    expect(again.body.message).toContain("already have a team called");
    expect((await Tm("ben", { action: "create", team: { name: "Orbit" } })).status).toBe(200);
    const other = await Tm("ana", { action: "create", team: { name: "Nebula" } });
    expect(other.status).toBe(200);
    // A rename onto a name in use is refused; onto a free one it frees the old.
    const clash = await Tm("ana", {
      action: "update",
      id: other.body.team.id,
      team: { name: "ORBIT" },
    });
    expect(clash.status).toBe(409);
    const renamed = await Tm("ana", {
      action: "update",
      id: other.body.team.id,
      team: { name: "Nebula Two" },
    });
    expect(renamed.status).toBe(200);
    expect((await Tm("ana", { action: "create", team: { name: "Nebula" } })).status).toBe(200);
    // Only the owner changes it.
    expect(
      (await Tm("ben", { action: "update", id: orbit, team: { name: "Mine now" } })).status,
    ).toBe(403);
  });

  it("only the owner invites, with a role each; invitees are told and see the invitation", async () => {
    expect(
      (
        await Tm("ben", {
          action: "invite",
          id: orbit,
          invites: [{ email: email("cai"), role: "Designer" }],
        })
      ).status,
    ).toBe(403);
    // A role is required, and kept to 40 characters.
    for (const role of ["", "  ", "x".repeat(41)]) {
      const bad = await Tm("ana", {
        action: "invite",
        id: orbit,
        invites: [{ email: email("ben"), role }],
      });
      expect(bad.status).toBe(400);
    }
    expect(
      (await Tm("ana", { action: "invite", id: orbit, invites: [{ email: email("ben") }] })).status,
    ).toBe(400);
    expect((await Tm("ana", { action: "invite", id: orbit, invites: [] })).status).toBe(400);
    expect((await stored(orbit)).invited).toEqual([]);

    const r = await Tm("ana", {
      action: "invite",
      id: orbit,
      invites: [
        { email: email("ben"), role: "Designer" },
        { email: email("cai"), role: "Smart contract engineer" },
        { email: email("dan"), role: "Community" },
      ],
    });
    expect(r.status).toBe(200);
    expect((await stored(orbit)).invited).toEqual([ids.ben, ids.cai, ids.dan]);
    // Invitations by email are shown to the owner by the address typed,
    // never by account, until they are accepted.
    expect(r.body.team.invited).toEqual([]);
    expect(
      r.body.team.emailInvites.map((x: { email: string; role: string }) => [x.email, x.role]),
    ).toEqual(
      [
        [email("ben"), "Designer"],
        [email("cai"), "Smart contract engineer"],
        [email("dan"), "Community"],
      ].sort((a, b) => a[0].localeCompare(b[0])),
    );
    expect((await stored(orbit)).roles).toEqual({
      [ids.ana]: "Lead",
      [ids.ben]: "Designer",
      [ids.cai]: "Smart contract engineer",
      [ids.dan]: "Community",
    });
    // An address with no account is taken the same way, and can be cancelled.
    const nobody = `nobody.${T}@example.com`;
    const pending = await Tm("ana", {
      action: "invite",
      id: orbit,
      invites: [{ email: nobody, role: "Designer" }],
    });
    expect(pending.status).toBe(200);
    const row = pending.body.team.emailInvites.find((x: { email: string }) => x.email === nobody);
    expect(row).toMatchObject({ email: nobody, role: "Designer" });
    const cancel = await Tm("ana", { action: "remove-member", id: orbit, member: row.key });
    expect(cancel.status).toBe(200);
    expect(cancel.body.team.emailInvites).toHaveLength(3);
    expect((await stored(orbit)).pendingEmails).toEqual([]);
    const mine = (await Tm("ben", undefined, "?mine=1")).body;
    expect(mine.invites.map((t: { id: string }) => t.id)).toEqual([orbit]);
    // The invitation card knows the role.
    expect(mine.invites[0].roles[ids.ben]).toBe("Designer");
    const note = (await notesOf("ben"))!.items[0];
    expect(note).toMatchObject({ kind: "team-invite", link: { to: "team", id: orbit } });
    expect(note.text).toBe("Ana invited you to join the team Orbit as Designer");
    expect((await notesOf("cai"))!.items[0].text).toBe(
      "Ana invited you to join the team Orbit as Smart contract engineer",
    );
    // The owner is never told about their own invitation.
    expect((await notesOf("ana"))?.items ?? []).toHaveLength(0);
  });

  it("still takes the older list of emails, each as a Member", async () => {
    const old = (await Tm("ben", { action: "create", team: { name: "Old Style" } })).body.team
      .id as string;
    const r = await Tm("ben", { action: "invite", id: old, people: [email("zed")] });
    expect(r.status).toBe(200);
    expect(r.body.team.emailInvites[0]).toMatchObject({ email: email("zed"), role: "Member" });
    expect((await stored(old)).roles![ids.zed]).toBe("Member");
    expect((await notesOf("zed"))!.items[0].text).toBe(
      "Ben invited you to join the team Old Style as Member",
    );
    expect((await Tm("zed", { action: "decline", id: old })).status).toBe(200);
    expect((await Tm("ben", { action: "delete", id: old })).status).toBe(200);
  });

  it("strangers cannot read the invitations, their roles or anyone's email", async () => {
    // (Every invitation here was made by email: see "invites by account id"
    // below for the rest.)
    for (const who of [null, "zed"]) {
      const t = (await Tm(who, undefined, `?id=${orbit}`)).body.team;
      expect(t.name).toBe("Orbit");
      expect(t.invited).toEqual([]);
      expect(t.emailInvites).toEqual([]);
      expect(t.emails).toEqual({});
      expect(JSON.stringify(t)).not.toContain("@example.com");
      // Only the owner's role, as nobody has joined yet.
      expect(t.roles).toEqual({ [ids.ana]: "Lead" });
      expect(JSON.stringify(t)).not.toContain("Designer");
    }
    // An invitee sees their own invitation only, with its role.
    const asCai = (await Tm("cai", undefined, `?id=${orbit}`)).body.team;
    expect(asCai.role).toBe("invited");
    expect(asCai.invited).toEqual([ids.cai]);
    expect(asCai.emails).toEqual({});
    expect(asCai.roles).toEqual({ [ids.ana]: "Lead", [ids.cai]: "Smart contract engineer" });
    expect(asCai.emailInvites).toEqual([]);
    expect(JSON.stringify(asCai)).not.toContain("@example.com");
    // The owner sees the addresses they typed, and nothing else.
    const asAna = (await Tm("ana", undefined, `?id=${orbit}`)).body.team;
    const dan = asAna.emailInvites.find((x: { email: string }) => x.email === email("dan"));
    expect(dan.role).toBe("Community");
    expect(asAna.roles[dan.key]).toBe("Community");
    expect(asAna.emails).toEqual({});
    expect(JSON.stringify(asAna)).not.toContain(email("ana"));
  });

  it("joins (telling the owner) with the invitation's role, declines, and refuses the uninvited", async () => {
    expect((await Tm("zed", { action: "join", id: orbit })).status).toBe(403);
    const joined = await Tm("ben", { action: "join", id: orbit });
    expect(joined.status).toBe(200);
    expect(joined.body.team.role).toBe("member");
    expect(joined.body.team.members).toEqual([ids.ben]);
    const told = (await notesOf("ana"))!.items[0];
    expect(told).toMatchObject({ kind: "team-joined", link: { to: "team", id: orbit } });
    expect(told.text).toBe("Ben accepted your invite to Orbit");
    // Nobody's address is looked up: a member sees none, the owner only the
    // one they typed to invite Ben.
    const asBen = (await Tm("ben", undefined, `?id=${orbit}`)).body.team;
    expect(asBen.emails).toEqual({});
    expect(JSON.stringify(asBen)).not.toContain("@example.com");
    expect((await Tm("ana", undefined, `?id=${orbit}`)).body.team.emails).toEqual({
      [ids.ben]: email("ben"),
    });
    // Cai joins too; the existing member hears about it.
    expect((await Tm("cai", { action: "join", id: orbit })).status).toBe(200);
    expect((await notesOf("ben"))!.items[0].text).toBe("Cai joined Orbit");
    // Roles carried over from the invitations, and now public.
    const seen = (await Tm(null, undefined, `?id=${orbit}`)).body.team;
    expect(seen.roles[ids.ben]).toBe("Designer");
    expect(seen.roles[ids.cai]).toBe("Smart contract engineer");

    expect((await Tm("dan", { action: "decline", id: orbit })).status).toBe(200);
    const after = (await Tm("ana", undefined, `?id=${orbit}`)).body.team;
    expect(after.invited).toEqual([]);
    expect(Object.keys((await stored(orbit)).roles!)).not.toContain(ids.dan);
    expect((await Tm("dan", undefined, "?mine=1")).body.invites).toEqual([]);
    expect((await Tm("dan", { action: "decline", id: orbit })).status).toBe(404);
  });

  it("only the owner changes roles, theirs included", async () => {
    const r = await Tm("ana", { action: "set-role", id: orbit, member: ids.ben, role: "Product" });
    expect(r.status).toBe(200);
    expect(r.body.team.roles[ids.ben]).toBe("Product");
    const own = await Tm("ana", {
      action: "set-role",
      id: orbit,
      member: ids.ana,
      role: "Founder",
    });
    expect(own.body.team.roles[ids.ana]).toBe("Founder");
    expect(
      (await Tm("ben", { action: "set-role", id: orbit, member: ids.ben, role: "Lead" })).status,
    ).toBe(403);
    expect(
      (await Tm("ben", { action: "set-role", id: orbit, member: ids.cai, role: "Lead" })).status,
    ).toBe(403);
    expect(
      (await Tm(null, { action: "set-role", id: orbit, member: ids.cai, role: "Lead" })).status,
    ).toBe(401);
    expect(
      (await Tm("ana", { action: "set-role", id: orbit, member: ids.zed, role: "Lead" })).status,
    ).toBe(404);
    for (const role of ["", "x".repeat(41)])
      expect(
        (await Tm("ana", { action: "set-role", id: orbit, member: ids.ben, role })).status,
      ).toBe(400);
    expect((await stored(orbit)).roles![ids.ben]).toBe("Product");
  });

  it("lists the team for its owner and members", async () => {
    for (const who of ["ana", "ben", "cai"]) {
      const mine = (await Tm(who, undefined, "?mine=1")).body.teams;
      expect(mine.map((t: { id: string }) => t.id)).toContain(orbit);
    }
    expect((await Tm(null, undefined, "?mine=1")).status).toBe(401);
  });

  it("registering for a hosted hackathon as the team pre-fills the event team's invitations", async () => {
    const now = Date.now();
    const created = await H("host", {
      action: "create",
      event: {
        kind: "hackathon",
        title: `Team Cup ${T}`,
        host: "Test host",
        startsAt: now - 1000,
        deadline: now + 7 * 86400_000,
        published: true,
      },
    });
    expect(created.status).toBe(200);
    const eventId = created.body.event.id as string;
    const team = (await Tm("ana", undefined, `?id=${orbit}`)).body.team;
    const registration = eventRegistrationFromTeam(team, ids.ana);
    expect(registration).toEqual({ team: "Orbit", invite: [ids.ben, ids.cai] });
    // As the dialog sends it: the members' emails.
    const r = await H("ana", {
      action: "register",
      id: eventId,
      registration: {
        team: registration.team,
        invite: registration.invite.map((p) => team.emails[p]),
      },
    });
    expect(r.status).toBe(200);
    expect(r.body.event.myTeam).toEqual({
      name: "Orbit",
      invited: [ids.ben, ids.cai],
      accepted: [],
    });
    // Members still accept for the event themselves.
    const asBen = (await H("ben", undefined, `?id=${eventId}`)).body.event;
    expect(asBen.registered).toBe(false);
    expect(asBen.invites.map((i: { from: string }) => i.from)).toEqual([ids.ana]);
    expect((await H("ben", { action: "join-team", id: eventId, captain: ids.ana })).status).toBe(
      200,
    );
    // The standing team is not changed by the event.
    expect((await Tm("ana", undefined, `?id=${orbit}`)).body.team.members).toEqual([
      ids.ben,
      ids.cai,
    ]);
  });

  it("members leave; the owner cannot; only the owner removes people; roles go with them", async () => {
    expect((await Tm("ana", { action: "leave", id: orbit })).status).toBe(409);
    expect((await Tm("ben", { action: "remove-member", id: orbit, member: ids.cai })).status).toBe(
      403,
    );
    const left = await Tm("cai", { action: "leave", id: orbit });
    expect(left.status).toBe(200);
    expect(left.body.team.members).toEqual([ids.ben]);
    expect(Object.keys((await stored(orbit)).roles!)).not.toContain(ids.cai);
    expect(
      (await Tm("cai", undefined, "?mine=1")).body.teams.map((t: { id: string }) => t.id),
    ).not.toContain(orbit);
    const removed = await Tm("ana", { action: "remove-member", id: orbit, member: ids.ben });
    expect(removed.status).toBe(200);
    expect(removed.body.team.members).toEqual([]);
    expect(Object.keys((await stored(orbit)).roles!)).toEqual([ids.ana]);
    expect((await Tm("ana", { action: "remove-member", id: orbit, member: ids.ana })).status).toBe(
      409,
    );
    // Removing also cancels an invitation, and its role.
    await Tm("ana", {
      action: "invite",
      id: orbit,
      invites: [{ email: email("dan"), role: "Marketing" }],
    });
    const cancelled = await Tm("ana", { action: "remove-member", id: orbit, member: ids.dan });
    expect(cancelled.body.team.invited).toEqual([]);
    expect(Object.keys((await stored(orbit)).roles!)).toEqual([ids.ana]);
    expect((await Tm("dan", undefined, "?mine=1")).body.invites).toEqual([]);
  });

  it("a team made before roles and logos is read and changed as before", async () => {
    const { hackathonStore } = await import("./store.server");
    const store = (await hackathonStore())!;
    const legacyId = `t-legacy-${T}`;
    await store.update<StandingTeam>(`teams/${legacyId}`, () => ({
      id: legacyId,
      name: "Legacy",
      bio: "",
      color: "slate",
      owner: ids.ana,
      members: [],
      invited: [ids.dan],
      createdAt: 1,
      updatedAt: 1,
    }));
    const seen = (await Tm(null, undefined, `?id=${legacyId}`)).body.team;
    expect(seen).toMatchObject({ logo: "", roles: { [ids.ana]: "Lead" } });
    expect((await Tm("dan", { action: "join", id: legacyId })).body.team.roles[ids.dan]).toBe(
      "Member",
    );
    const set = await Tm("ana", {
      action: "set-role",
      id: legacyId,
      member: ids.dan,
      role: "Designer",
    });
    expect(set.body.team.roles).toEqual({ [ids.ana]: "Lead", [ids.dan]: "Designer" });
    expect((await Tm("dan", { action: "leave", id: legacyId })).status).toBe(200);
    expect((await stored(legacyId)).roles).toEqual({});
  });

  it("takes a logo uploaded here only, and deletes the old one when it changes", async () => {
    const outside = await Tm("ana", {
      action: "update",
      id: orbit,
      team: { name: "Orbit", logo: "https://evil.example/logo.png" },
    });
    expect(outside.status).toBe(400);
    expect(outside.body.message).toContain("logo");
    const elsewhere = await Tm("ana", {
      action: "create",
      team: { name: "Elsewhere", logo: "https://evil.example/a.png" },
    });
    expect(elsewhere.status).toBe(400);

    const first = await uploadLogo("ana");
    const r = await Tm("ana", {
      action: "update",
      id: orbit,
      team: { name: "Orbit", color: "violet", logo: first },
    });
    expect(r.status).toBe(200);
    expect(r.body.team.logo).toBe(first);
    expect((await Tm(null, undefined, `?id=${orbit}`)).body.team.logo).toBe(first);
    // A change that leaves the logo out keeps it.
    const kept = await Tm("ana", { action: "update", id: orbit, team: { name: "Orbit" } });
    expect(kept.body.team.logo).toBe(first);
    expect(await imageStatus(first)).toBe(200);

    // Replaced: the old one is deleted.
    const second = await uploadLogo("ana");
    await Tm("ana", { action: "update", id: orbit, team: { name: "Orbit", logo: second } });
    expect(await imageStatus(first)).toBe(404);
    expect(await imageStatus(second)).toBe(200);

    // Cleared: gone too.
    const cleared = await Tm("ana", {
      action: "update",
      id: orbit,
      team: { name: "Orbit", logo: "" },
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.team.logo).toBe("");
    expect(await imageStatus(second)).toBe(404);

    // Someone else's upload may be shown, but the team never deletes it.
    const bens = await uploadLogo("ben");
    await Tm("ana", { action: "update", id: orbit, team: { name: "Orbit", logo: bens } });
    await Tm("ana", { action: "update", id: orbit, team: { name: "Orbit", logo: "" } });
    expect(await imageStatus(bens)).toBe(200);

    // Created with one: the logo goes when the team is deleted.
    const third = await uploadLogo("ana");
    const made = await Tm("ana", { action: "create", team: { name: "Logo Team", logo: third } });
    expect(made.status).toBe(200);
    expect(made.body.team.logo).toBe(third);
    expect((await Tm("ana", { action: "delete", id: made.body.team.id })).status).toBe(200);
    expect(await imageStatus(third)).toBe(404);
  });

  it("only the owner deletes; the name is free again afterwards", async () => {
    await Tm("ana", { action: "invite", id: orbit, people: [email("ben")] });
    await Tm("ben", { action: "join", id: orbit });
    expect((await Tm("ben", { action: "delete", id: orbit })).status).toBe(403);
    const r = await Tm("ana", { action: "delete", id: orbit });
    expect(r.status).toBe(200);
    expect(r.body.team).toBeNull();
    expect((await Tm(null, undefined, `?id=${orbit}`)).status).toBe(404);
    expect(
      (await Tm("ben", undefined, "?mine=1")).body.teams.map((t: { id: string }) => t.id),
    ).not.toContain(orbit);
    expect((await Tm("ana", { action: "create", team: { name: "Orbit" } })).status).toBe(200);
  });
});

describe("deleting an account", () => {
  let owned = "";
  let theirs = "";
  let invitedTo = "";

  it("deletes the teams it owns (and their logos), takes it off others' and drops its invitations", async () => {
    // Zed owns a team Cai is on; Zed is on Dan's team and invited to another.
    const logo = await uploadLogo("zed");
    owned = (await Tm("zed", { action: "create", team: { name: "Zed Squad", logo } })).body.team.id;
    await Tm("zed", { action: "invite", id: owned, people: [email("cai")] });
    await Tm("cai", { action: "join", id: owned });
    theirs = (await Tm("dan", { action: "create", team: { name: "Dan Crew" } })).body.team.id;
    invitedTo = (await Tm("dan", { action: "create", team: { name: "Dan Two" } })).body.team.id;
    await Tm("dan", {
      action: "invite",
      id: theirs,
      invites: [{ email: email("zed"), role: "Designer" }],
    });
    await Tm("zed", { action: "join", id: theirs });
    await Tm("dan", {
      action: "invite",
      id: invitedTo,
      invites: [{ email: email("zed"), role: "Frontend" }],
    });

    const r = await A("zed", { action: "delete-account", password: PASSWORD, confirm: "DELETE" });
    expect(r.status).toBe(200);

    // Owned: gone, its logo too, and gone from its member's list.
    expect((await Tm(null, undefined, `?id=${owned}`)).status).toBe(404);
    expect(await imageStatus(logo)).toBe(404);
    expect(
      (await Tm("cai", undefined, "?mine=1")).body.teams.map((t: { id: string }) => t.id),
    ).not.toContain(owned);
    // On someone else's team: removed with its role, the team stays.
    const crew = (await Tm("dan", undefined, `?id=${theirs}`)).body.team;
    expect(crew.members).toEqual([]);
    expect(Object.keys((await stored(theirs)).roles!)).not.toContain(ids.zed);
    // Invited: the invitation is dropped, with its role.
    expect((await Tm("dan", undefined, `?id=${invitedTo}`)).body.team.invited).toEqual([]);
    expect(Object.keys((await stored(invitedTo)).roles!)).not.toContain(ids.zed);
    // Its own lists are empty.
    const { hackathonStore } = await import("./store.server");
    const store = (await hackathonStore())!;
    expect((await store.get<{ ids: string[] }>(`teams-by/${ids.zed}`))?.ids).toEqual([]);
    expect((await store.get<{ ids: string[] }>(`teams-invites/${ids.zed}`))?.ids).toEqual([]);
  });

  it("can be run again (idempotent)", async () => {
    const { hackathonStore } = await import("./store.server");
    const { forgetTeams } = await import("./teams.server");
    await forgetTeams((await hackathonStore())!, ids.zed);
    expect((await Tm("dan", undefined, `?id=${theirs}`)).status).toBe(200);
  });
});

describe("emails on standing teams", () => {
  let crew = "";
  beforeAll(async () => {
    for (const who of ["eli", "fay", "gus"]) await account(who);
    crew = (await Tm("eli", { action: "create", team: { name: "Mail Crew" } })).body.team.id;
  });

  it("an owner who invites by account id never sees that person's email; strangers see none", async () => {
    const r = await Tm("eli", {
      action: "invite",
      id: crew,
      invites: [{ email: ids.fay, role: "Designer" }],
    });
    expect(r.status).toBe(200);
    expect(r.body.team.invited).toEqual([ids.fay]);
    expect(r.body.team.emails).toEqual({});
    expect(JSON.stringify(r.body)).not.toContain(email("fay"));
    // Not after Fay joins either: the owner never typed her address.
    expect((await Tm("fay", { action: "join", id: crew })).status).toBe(200);
    for (const who of ["eli", "fay", "gus", null]) {
      const t = (await Tm(who, undefined, `?id=${crew}`)).body.team;
      expect(JSON.stringify(t)).not.toContain("@example.com");
      expect(t.emails).toEqual({});
    }
    const mine = (await Tm("eli", undefined, "?mine=1")).body.teams;
    expect(JSON.stringify(mine)).not.toContain(email("fay"));
  });

  it("answers an invitation by email alike whether or not the address has an account", async () => {
    const shape = (team: Record<string, unknown>) =>
      JSON.stringify({
        ...team,
        id: "",
        name: "",
        createdAt: 0,
        updatedAt: 0,
        emailInvites: (team.emailInvites as Array<Record<string, string>>).map((x) => ({
          ...x,
          key: "",
          email: "",
        })),
        roles: Object.values(team.roles as Record<string, string>),
      });
    const a = (await Tm("gus", { action: "create", team: { name: "Gus A" } })).body.team.id;
    const b = (await Tm("gus", { action: "create", team: { name: "Gus B" } })).body.team.id;
    const known = await Tm("gus", {
      action: "invite",
      id: a,
      invites: [{ email: email("eli"), role: "Frontend" }],
    });
    const unknown = await Tm("gus", {
      action: "invite",
      id: b,
      invites: [{ email: `no.account.${T}@example.com`, role: "Frontend" }],
    });
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(shape(known.body.team)).toBe(shape(unknown.body.team));
    // The account invited is told in the app; the owner cannot see it.
    expect((await notesOf("eli"))!.items[0].text).toBe(
      "Gus invited you to join the team Gus A as Frontend",
    );
  });

  it("event teammates: an address without an account is left out without a word", async () => {
    const now = Date.now();
    const created = await H("host", {
      action: "create",
      event: {
        kind: "hackathon",
        title: `Quiet Cup ${T}`,
        host: "Test host",
        startsAt: now - 1000,
        deadline: now + 7 * 86400_000,
        published: true,
      },
    });
    const eventId = created.body.event.id as string;
    const r = await H("gus", {
      action: "register",
      id: eventId,
      registration: { team: "Gus", invite: [email("fay"), `nobody.event.${T}@example.com`] },
    });
    expect(r.status).toBe(200);
    expect(r.body.event.myTeam.invited).toEqual([ids.fay]);
    // Judges and organisers (set by approved hosts) are still refused plainly.
    const judges = await H("host", {
      action: "update",
      id: eventId,
      event: {
        kind: "hackathon",
        title: `Quiet Cup ${T}`,
        host: "Test host",
        startsAt: now - 1000,
        deadline: now + 7 * 86400_000,
        published: true,
        judges: [`nobody.judge.${T}@example.com`],
      },
    });
    expect(judges.status).toBe(400);
    expect(judges.body.message).toMatch(/no DevStation Hackathons account/);
  });

  it("an invitation to an address without an account waits, and is theirs once they confirm it", async () => {
    const newcomer = `newcomer.${T}@example.com`;
    const r = await Tm("eli", {
      action: "invite",
      id: crew,
      invites: [{ email: newcomer.toUpperCase(), role: "Smart contract engineer" }],
    });
    expect(r.status).toBe(200);
    expect((await stored(crew)).pendingEmails).toMatchObject([
      { email: newcomer, role: "Smart contract engineer" },
    ]);
    // Only its owner sees the address.
    expect(JSON.stringify((await Tm("fay", undefined, `?id=${crew}`)).body)).not.toContain(
      newcomer,
    );

    // They sign up with that address and confirm it.
    const { userStore } = await import("@/lib/users/store.server");
    const users = (await userStore())!;
    const signup = await A(null, {
      action: "register",
      name: "Newcomer",
      email: newcomer,
      password: PASSWORD,
      acceptTerms: true,
    });
    expect(signup.status).toBe(200);
    const pendingUser = (await users.byEmail(newcomer))!;
    await users.putCode(newcomer, "verify", "818181", Date.now() + 61_000);
    const verified = await A(null, {
      action: "verify",
      email: newcomer,
      code: "818181",
      password: PASSWORD,
    });
    expect(verified.status).toBe(200);
    const { SESSION_COOKIE } = await import("@/lib/users/session.server");
    sessions.newcomer = `${SESSION_COOKIE}=${await users.startSession(
      (await users.byId(pendingUser.id))!,
      Date.now(),
    )}`;
    ids.newcomer = pendingUser.id;

    const team = await stored(crew);
    expect(team.pendingEmails).toEqual([]);
    expect(team.invited).toContain(ids.newcomer);
    expect(team.roles![ids.newcomer]).toBe("Smart contract engineer");
    const mine = (await Tm("newcomer", undefined, "?mine=1")).body;
    expect(mine.invites.map((t: { id: string }) => t.id)).toEqual([crew]);
    expect((await notesOf("newcomer"))!.items[0].text).toBe(
      "Eli invited you to join the team Mail Crew as Smart contract engineer",
    );
    // The owner still sees it by the address typed, then as a member.
    const asEli = (await Tm("eli", undefined, `?id=${crew}`)).body.team;
    expect(asEli.invited).not.toContain(ids.newcomer);
    expect(asEli.emailInvites.map((x: { email: string }) => x.email)).toEqual([newcomer]);
    expect((await Tm("newcomer", { action: "join", id: crew })).status).toBe(200);
    const after = (await Tm("eli", undefined, `?id=${crew}`)).body.team;
    expect(after.members).toContain(ids.newcomer);
    expect(after.emails).toEqual({ [ids.newcomer]: newcomer });
    expect(after.emailInvites).toEqual([]);
  });

  it("waiting invitations count toward the team's size", () => {
    let t = createTeam({ name: "Big", bio: "", color: "orange" }, "u_owner1", "t-big-123", 1);
    const many = Array.from({ length: 10 }, (_, i) => ({ email: `p${i}@x.co`, role: "Developer" }));
    t = inviteToTeam(t, "u_owner1", [], 2, many);
    expect(() => inviteToTeam(t, "u_owner1", [{ id: "u_someone1", role: "Developer" }], 3)).toThrow(
      /at most/,
    );
    expect(() =>
      inviteToTeam(t, "u_owner1", [], 3, [{ email: "q@x.co", role: "Developer" }]),
    ).toThrow(/at most/);
  });
});
