import { beforeAll, describe, expect, it } from "bun:test";
import { adminEmails, adminList, isAdmin } from "./hosting";

// Hosting hackathons: anyone signed in applies, an admin approves, and only
// then can the account create events.

describe("hosting rules", () => {
  it("reads admins by email, id or wallet", () => {
    const admins = adminList(
      " Boss@Example.com , u_admin1, 0xABCDEF0000000000000000000000000000000001 ",
    );
    const base = { id: "u_x", email: "x@example.com" };
    expect(isAdmin({ ...base, email: "boss@example.com" }, admins)).toBe(true);
    expect(isAdmin({ ...base, id: "u_admin1" }, admins)).toBe(true);
    expect(
      isAdmin(
        { ...base, wallet: { address: "0xabcdef0000000000000000000000000000000001" } },
        admins,
      ),
    ).toBe(true);
    expect(isAdmin(base, admins)).toBe(false);
    expect(isAdmin(null, admins)).toBe(false);
    expect(adminEmails(admins)).toEqual(["boss@example.com"]);
  });
});

type Handler = (ctx: { request: Request }) => Promise<Response>;
let hosts: Record<string, Handler>;
let hacks: Record<string, Handler>;
const sessions: Record<string, string> = {};

async function account(name: string, email: string) {
  const { userStore, newUserId } = await import("@/lib/users/store.server");
  const { SESSION_COOKIE } = await import("@/lib/users/session.server");
  const { emptyProfile } = await import("@/lib/users/model");
  const users = (await userStore())!;
  const now = Date.now();
  const user = await users.create({
    id: newUserId(),
    email,
    emailVerified: true,
    name,
    passwordHash: "x",
    createdAt: now,
    updatedAt: now,
    profile: emptyProfile(),
    sessionEpoch: 1,
  });
  sessions[name] = `${SESSION_COOKIE}=${await users.startSession(user, now)}`;
  return user;
}

const T = Date.now();
const ADMIN = `admin.${T}@example.com`;

beforeAll(async () => {
  process.env.HACKATHON_ORGANISERS = ADMIN;
  const handlers = (r: unknown) =>
    (r as { options: { server: { handlers: Record<string, Handler> } } }).options.server.handlers;
  hosts = handlers((await import("@/routes/api.hackathon-hosts")).Route);
  hacks = handlers((await import("@/routes/api.hackathons")).Route);
  await account("admin", ADMIN);
  await account("host", `host.${T}@example.com`);
  await account("other", `other.${T}@example.com`);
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
  // Answers are read loosely in these tests.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, body: (await res.json()) as any };
};

const application = {
  organisation: "QIE Builders Guild",
  website: "https://example.org",
  role: "Community lead",
  eventName: "QIE Winter Build",
  kind: "hackathon",
  startsOn: "2027-01-10",
  endsOn: "2027-02-10",
  prizePool: "5,000 QIE across 3 prizes",
  description: "A month-long build sprint for consumer apps on QIE mainnet, judged on traction.",
};
const event = {
  kind: "hackathon",
  title: `Winter Build ${T}`,
  host: "QIE Builders Guild",
  startsAt: Date.now(),
  deadline: Date.now() + 30 * 86400_000,
  published: true,
  prizes: [{ id: "main", label: "Winner", amount: "100", currency: "QIE", chainId: 1983 }],
};

describe("/api/hackathon-hosts", () => {
  let requestId = "";

  it("needs an account to apply", async () => {
    expect(
      (await call(hosts, "/api/hackathon-hosts", null, { action: "apply", application })).status,
    ).toBe(401);
  });

  it("an account cannot create events before it is approved", async () => {
    expect((await call(hacks, "/api/hackathons", "host", { action: "create", event })).status).toBe(
      403,
    );
    expect((await call(hosts, "/api/hackathon-hosts", "host")).body.canCreate).toBe(false);
  });

  it("applies once, and the admin sees the application", async () => {
    const r = await call(hosts, "/api/hackathon-hosts", "host", { action: "apply", application });
    expect(r.status).toBe(200);
    requestId = r.body.request.id;
    expect(
      (await call(hosts, "/api/hackathon-hosts", "host", { action: "apply", application })).status,
    ).toBe(409);
    const admin = await call(hosts, "/api/hackathon-hosts", "admin");
    expect(admin.body.isAdmin).toBe(true);
    expect(admin.body.requests.map((x: { id: string }) => x.id)).toContain(requestId);
    // Applicants never see the list.
    expect((await call(hosts, "/api/hackathon-hosts", "host")).body.requests).toBeUndefined();
  });

  it("only an admin decides", async () => {
    const r = await call(hosts, "/api/hackathon-hosts", "other", {
      action: "decide",
      id: requestId,
      approve: true,
    });
    expect(r.status).toBe(403);
  });

  it("once approved, the host can create a hackathon", async () => {
    const r = await call(hosts, "/api/hackathon-hosts", "admin", {
      action: "decide",
      id: requestId,
      approve: true,
    });
    expect(r.body.request.status).toBe("approved");
    expect((await call(hosts, "/api/hackathon-hosts", "host")).body.canCreate).toBe(true);
    const created = await call(hacks, "/api/hackathons", "host", { action: "create", event });
    expect(created.status).toBe(200);
    expect(created.body.event.title).toBe(event.title);
    // Someone else still cannot.
    expect(
      (await call(hacks, "/api/hackathons", "other", { action: "create", event })).status,
    ).toBe(403);
  });
});

describe("an application from an account deleted since", () => {
  it("cannot be approved, whether deletion cleared it or the account is simply gone", async () => {
    const { userStore } = await import("@/lib/users/store.server");
    const { hackathonStore } = await import("./store.server");
    const { deleteAccountData } = await import("./account-deletion.server");
    const users = (await userStore())!;
    const store = (await hackathonStore())!;
    const apply = async (who: string) => {
      const r = await call(hosts, "/api/hackathon-hosts", who, { action: "apply", application });
      expect(r.status).toBe(200);
      return r.body.request.id as string;
    };

    // Deleted the usual way: the application is cleared with the account.
    const gone = await account("gone", `gone.${T}@example.com`);
    const goneRequest = await apply("gone");
    await deleteAccountData(store, gone.id, Date.now());
    await users.remove(gone.id, Date.now());
    const admin = await call(hosts, "/api/hackathon-hosts", "admin");
    expect(admin.body.requests.map((x: { id: string }) => x.id)).not.toContain(goneRequest);
    const r1 = await call(hosts, "/api/hackathon-hosts", "admin", {
      action: "decide",
      id: goneRequest,
      approve: true,
    });
    expect(r1.status).toBe(410);

    // The account went but its application was left as it was.
    const left = await account("left", `left.${T}@example.com`);
    const leftRequest = await apply("left");
    await users.remove(left.id, Date.now());
    const r2 = await call(hosts, "/api/hackathon-hosts", "admin", {
      action: "decide",
      id: leftRequest,
      approve: true,
    });
    expect(r2.status).toBe(410);
    const approved = await store.get<Record<string, unknown>>("hosts/approved");
    expect(approved?.[gone.id]).toBeUndefined();
    expect(approved?.[left.id]).toBeUndefined();
  });
});
