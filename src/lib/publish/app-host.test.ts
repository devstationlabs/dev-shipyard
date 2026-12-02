import { describe, expect, test } from "bun:test";
import { addAppHost, removeAppHost } from "./app-host.server";

// Each published app's hostname becomes a domain alias of the site, through
// Netlify's API, without dropping the aliases already there.

const env = { NETLIFY_AUTH_TOKEN: "tok", SITE_ID: "site-1" } as NodeJS.ProcessEnv;

function fakeNetlify(start: string[]) {
  let aliases = [...start];
  const calls: string[] = [];
  const impl = (async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer tok");
    if (init?.method === "PATCH") aliases = JSON.parse(String(init.body)).domain_aliases;
    return Response.json({ domain_aliases: aliases });
  }) as unknown as typeof fetch;
  return { impl, calls, aliases: () => aliases };
}

describe("app hostnames on Netlify", () => {
  test("adds the hostname and keeps the others", async () => {
    const n = fakeNetlify(["console.devstation.online", "hackathon.devstation.online"]);
    expect(await addAppHost("Orbit.devstation.online", n.impl, env)).toEqual({ ok: true });
    expect(n.aliases()).toEqual([
      "console.devstation.online",
      "hackathon.devstation.online",
      "orbit.devstation.online",
    ]);
    expect(n.calls[0]).toBe("GET https://api.netlify.com/api/v1/sites/site-1");
  });

  test("does nothing when it is already there, and removes only that one", async () => {
    const n = fakeNetlify(["console.devstation.online", "orbit.devstation.online"]);
    await addAppHost("orbit.devstation.online", n.impl, env);
    expect(n.calls.filter((c) => c.startsWith("PATCH"))).toHaveLength(0);
    await removeAppHost("orbit.devstation.online", n.impl, env);
    expect(n.aliases()).toEqual(["console.devstation.online"]);
  });

  test("finds the site by its domain when Netlify gives no id", async () => {
    const n = fakeNetlify([]);
    await addAppHost("orbit.devstation.online", n.impl, { NETLIFY_AUTH_TOKEN: "tok" } as never);
    expect(n.calls[0]).toBe("GET https://api.netlify.com/api/v1/sites/devstation.online");
  });

  test("says why when Netlify refuses", async () => {
    const refuse = (async () => new Response("no", { status: 401 })) as unknown as typeof fetch;
    const r = await addAppHost("orbit.devstation.online", refuse, env);
    expect(r.ok).toBe(false);
  });
});
