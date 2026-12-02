import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { NoteBox } from "./notifications";
import {
  createTeam,
  eventRegistrationFromTeam,
  inviteToTeam,
  joinTeam,
  teamInputSchema,
  viewTeam,
} from "./teams";

// Standing teams (teams.ts): creating one, unique names per owner, inviting,
// joining, declining, leaving and removing; who may do what and see what;
// registering for a hosted hackathon as a team; and what deleting an account
// does to teams.

type Handler = (ctx: { request: Request }) => Promise<Response>;
let auth: Record<string, Handler>;
let teams: Record<string, Handler>;
let hacks: Record<string, Handler>;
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
    t = inviteToTeam(t, "u_owner1", ["u_mem1", "u_mem2", "u_pending"], 2);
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
      owner: ids.ana,
      members: [],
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

  it("only the owner invites; invitees are told and see the invitation", async () => {
    expect((await Tm("ben", { action: "invite", id: orbit, people: [email("cai")] })).status).toBe(
      403,
    );
    const r = await Tm("ana", {
      action: "invite",
      id: orbit,
      people: [email("ben"), email("cai"), email("dan")],
    });
    expect(r.status).toBe(200);
    expect(r.body.team.invited).toEqual([ids.ben, ids.cai, ids.dan]);
    // Nobody unknown can be invited.
    expect(
      (await Tm("ana", { action: "invite", id: orbit, people: ["nobody@example.com"] })).status,
    ).toBe(400);
    const mine = (await Tm("ben", undefined, "?mine=1")).body;
    expect(mine.invites.map((t: { id: string }) => t.id)).toEqual([orbit]);
    const note = (await notesOf("ben"))!.items[0];
    expect(note).toMatchObject({ kind: "team-invite", link: { to: "team", id: orbit } });
    expect(note.text).toContain("Orbit");
    // The owner is never told about their own invitation.
    expect((await notesOf("ana"))?.items ?? []).toHaveLength(0);
  });

  it("strangers cannot read the invitations or anyone's email", async () => {
    for (const who of [null, "zed"]) {
      const t = (await Tm(who, undefined, `?id=${orbit}`)).body.team;
      expect(t.name).toBe("Orbit");
      expect(t.invited).toEqual([]);
      expect(t.emails).toEqual({});
      expect(JSON.stringify(t)).not.toContain("@example.com");
    }
    // An invitee sees their own invitation only.
    const asCai = (await Tm("cai", undefined, `?id=${orbit}`)).body.team;
    expect(asCai.role).toBe("invited");
    expect(asCai.invited).toEqual([ids.cai]);
    expect(asCai.emails).toEqual({});
    // The owner sees everyone's.
    const asAna = (await Tm("ana", undefined, `?id=${orbit}`)).body.team;
    expect(asAna.emails[ids.dan]).toBe(email("dan"));
  });

  it("joins (telling the owner), declines, and refuses the uninvited", async () => {
    expect((await Tm("zed", { action: "join", id: orbit })).status).toBe(403);
    const joined = await Tm("ben", { action: "join", id: orbit });
    expect(joined.status).toBe(200);
    expect(joined.body.team.role).toBe("member");
    expect(joined.body.team.members).toEqual([ids.ben]);
    const told = (await notesOf("ana"))!.items[0];
    expect(told).toMatchObject({ kind: "team-joined", link: { to: "team", id: orbit } });
    expect(told.text).toBe("Ben accepted your invite to Orbit");
    // A member sees the team's emails.
    expect((await Tm("ben", undefined, `?id=${orbit}`)).body.team.emails[ids.ana]).toBe(
      email("ana"),
    );
    // Cai joins too; the existing member hears about it.
    expect((await Tm("cai", { action: "join", id: orbit })).status).toBe(200);
    expect((await notesOf("ben"))!.items[0].text).toBe("Cai joined Orbit");

    expect((await Tm("dan", { action: "decline", id: orbit })).status).toBe(200);
    const after = (await Tm("ana", undefined, `?id=${orbit}`)).body.team;
    expect(after.invited).toEqual([]);
    expect((await Tm("dan", undefined, "?mine=1")).body.invites).toEqual([]);
    expect((await Tm("dan", { action: "decline", id: orbit })).status).toBe(404);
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

  it("members leave; the owner cannot; only the owner removes people", async () => {
    expect((await Tm("ana", { action: "leave", id: orbit })).status).toBe(409);
    expect((await Tm("ben", { action: "remove-member", id: orbit, member: ids.cai })).status).toBe(
      403,
    );
    const left = await Tm("cai", { action: "leave", id: orbit });
    expect(left.status).toBe(200);
    expect(left.body.team.members).toEqual([ids.ben]);
    expect(
      (await Tm("cai", undefined, "?mine=1")).body.teams.map((t: { id: string }) => t.id),
    ).not.toContain(orbit);
    const removed = await Tm("ana", { action: "remove-member", id: orbit, member: ids.ben });
    expect(removed.status).toBe(200);
    expect(removed.body.team.members).toEqual([]);
    expect((await Tm("ana", { action: "remove-member", id: orbit, member: ids.ana })).status).toBe(
      409,
    );
    // Removing also cancels an invitation.
    await Tm("ana", { action: "invite", id: orbit, people: [email("dan")] });
    const cancelled = await Tm("ana", { action: "remove-member", id: orbit, member: ids.dan });
    expect(cancelled.body.team.invited).toEqual([]);
    expect((await Tm("dan", undefined, "?mine=1")).body.invites).toEqual([]);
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

  it("deletes the teams it owns, takes it off others' and drops its invitations", async () => {
    // Zed owns a team Cai is on; Zed is on Dan's team and invited to another.
    owned = (await Tm("zed", { action: "create", team: { name: "Zed Squad" } })).body.team.id;
    await Tm("zed", { action: "invite", id: owned, people: [email("cai")] });
    await Tm("cai", { action: "join", id: owned });
    theirs = (await Tm("dan", { action: "create", team: { name: "Dan Crew" } })).body.team.id;
    invitedTo = (await Tm("dan", { action: "create", team: { name: "Dan Two" } })).body.team.id;
    await Tm("dan", { action: "invite", id: theirs, people: [email("zed")] });
    await Tm("zed", { action: "join", id: theirs });
    await Tm("dan", { action: "invite", id: invitedTo, people: [email("zed")] });

    const r = await A("zed", { action: "delete-account", password: PASSWORD, confirm: "DELETE" });
    expect(r.status).toBe(200);

    // Owned: gone, and gone from its member's list.
    expect((await Tm(null, undefined, `?id=${owned}`)).status).toBe(404);
    expect(
      (await Tm("cai", undefined, "?mine=1")).body.teams.map((t: { id: string }) => t.id),
    ).not.toContain(owned);
    // On someone else's team: removed, the team stays.
    const crew = (await Tm("dan", undefined, `?id=${theirs}`)).body.team;
    expect(crew.members).toEqual([]);
    // Invited: the invitation is dropped.
    expect((await Tm("dan", undefined, `?id=${invitedTo}`)).body.team.invited).toEqual([]);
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
