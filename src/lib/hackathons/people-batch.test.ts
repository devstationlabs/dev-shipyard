import { afterEach, beforeAll, describe, expect, it } from "bun:test";

// Lists of people read their profiles in one request (GET /api/people), not
// one request per person.

type Handler = (ctx: { request: Request }) => Promise<Response>;
let people: Record<string, Handler>;
const ids: Record<string, string> = {};
const T = Date.now();

beforeAll(async () => {
  const { userStore, newUserId } = await import("@/lib/users/store.server");
  const { emptyProfile } = await import("@/lib/users/model");
  const users = (await userStore())!;
  for (const [name, verified] of [
    ["Pia", true],
    ["Quin", true],
    ["Unconfirmed", false],
  ] as const) {
    const user = await users.create({
      id: newUserId(),
      email: `${name.toLowerCase()}.people.${T}@example.com`,
      emailVerified: verified,
      name,
      passwordHash: "x",
      createdAt: T,
      updatedAt: T,
      profile: emptyProfile(),
      sessionEpoch: 1,
    });
    ids[name] = user.id;
  }
  people = (
    (await import("@/routes/api.people")).Route as unknown as {
      options: { server: { handlers: Record<string, Handler> } };
    }
  ).options.server.handlers;
});

const ask = async (q: string) => {
  const res = await people.GET({
    request: new Request(`https://hackathon.example/api/people${q}`),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

describe("GET /api/people", () => {
  it("answers several people at once, null for one that is not a confirmed account", async () => {
    const r = await ask(`?ids=${ids.Pia},${ids.Quin},${ids.Unconfirmed},u_gone0000,not-an-id`);
    expect(r.status).toBe(200);
    const profiles = r.body.profiles as Record<string, { name: string } | null>;
    expect(profiles[ids.Pia]?.name).toBe("Pia");
    expect(profiles[ids.Quin]?.name).toBe("Quin");
    expect(profiles[ids.Unconfirmed]).toBeNull();
    expect(profiles.u_gone0000).toBeNull();
    expect(Object.keys(profiles)).not.toContain("not-an-id");
    // Only the public view: no email.
    expect(JSON.stringify(profiles)).not.toContain("@example.com");
  });

  it("refuses too many at once", async () => {
    const { PEOPLE_MAX } = await import("@/routes/api.people");
    const many = Array.from({ length: PEOPLE_MAX + 1 }, (_, i) => `u_many${i}x${T}`).join(",");
    expect((await ask(`?ids=${many}`)).status).toBe(400);
  });
});

describe("fetchPerson", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("gathers the asks made together into one request", async () => {
    const { fetchPerson } = await import("./people-client");
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      return people.GET({ request: new Request(`https://hackathon.example${url}`) });
    }) as typeof fetch;
    const [a, b, again, gone] = await Promise.all([
      fetchPerson(ids.Pia),
      fetchPerson(ids.Quin),
      fetchPerson(ids.Pia),
      fetchPerson("u_gone0000"),
    ]);
    expect(urls).toHaveLength(1);
    expect(a?.name).toBe("Pia");
    expect(again?.name).toBe("Pia");
    expect(b?.name).toBe("Quin");
    expect(gone).toBeNull();
  });

  it("a failed request is an error for each, not a deleted account", async () => {
    const { fetchPerson } = await import("./people-client");
    globalThis.fetch = (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch;
    await expect(fetchPerson(ids.Pia)).rejects.toThrow("Could not load");
  });
});
