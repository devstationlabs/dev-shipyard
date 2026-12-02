import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  LOGIN_MAX_FAILURES,
  afterFailedLogin,
  checkCode,
  emptyProfile,
  isLocked,
  passwordProblem,
  publicView,
  type User,
} from "./model";
import { hashPassword, verifyPassword } from "./password.server";

// Accounts for DevStation Hackathons: the rules, the password hashing, and the
// whole /api/auth flow against the test document store.

describe("account rules", () => {
  it("refuses weak passwords", () => {
    expect(passwordProblem("short")).toMatch(/at least/);
    expect(passwordProblem("password123")).toMatch(/common/);
    expect(passwordProblem("aaaaaaaaaaaa")).toMatch(/repetitive/);
    expect(passwordProblem("ada.lovelace-2026", "ada.lovelace@example.com")).toMatch(/email/);
    expect(passwordProblem("correct horse battery")).toBeNull();
  });

  it("pauses sign-in after too many wrong passwords", () => {
    let u = { failures: 0 } as User;
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) u = afterFailedLogin(u, 1000);
    expect(isLocked(u, 1001)).toBe(true);
    expect(isLocked(u, 1000 + 16 * 60_000)).toBe(false);
  });

  it("checks codes for purpose, expiry and attempts", () => {
    const c = { purpose: "verify" as const, codeHash: "x", expiresAt: 100, sentAt: 0, attempts: 0 };
    expect(checkCode(c, "verify", true, 50)).toBe("ok");
    expect(checkCode(c, "reset", true, 50)).toBe("none");
    expect(checkCode(c, "verify", true, 150)).toBe("expired");
    expect(checkCode({ ...c, attempts: 5 }, "verify", true, 50)).toBe("too_many");
    expect(checkCode(c, "verify", false, 50)).toBe("wrong");
  });

  it("never shows an email in a public profile", () => {
    const u: User = {
      id: "u_abc1",
      email: "a@b.co",
      emailVerified: true,
      name: "Ada",
      passwordHash: "x",
      createdAt: 0,
      updatedAt: 0,
      profile: emptyProfile(),
      sessionEpoch: 1,
    };
    expect(JSON.stringify(publicView(u))).not.toContain("a@b.co");
    expect(JSON.stringify(publicView(u))).not.toContain("passwordHash");
  });
});

describe("password hashing", () => {
  it("verifies the right password only, with a fresh salt each time", async () => {
    const a = await hashPassword("correct horse battery");
    const b = await hashPassword("correct horse battery");
    expect(a).not.toBe(b);
    expect(a.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("correct horse battery", a)).toBe(true);
    expect(await verifyPassword("wrong horse battery", a)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
});

// --- /api/auth end to end ----------------------------------------------------

type Handler = (ctx: { request: Request }) => Promise<Response>;
let GET: Handler;
let POST: Handler;
const mails: string[] = [];
const realInfo = console.info;

beforeAll(async () => {
  console.info = (...args: unknown[]) => {
    const text = args.map(String).join(" ");
    if (text.includes("[devstation] mail to")) mails.push(text);
    else realInfo(...args);
  };
  const { Route } = await import("@/routes/api.auth");
  const h = (Route as unknown as { options: { server: { handlers: Record<string, Handler> } } })
    .options.server.handlers;
  GET = h.GET;
  POST = h.POST;
});
afterAll(() => {
  console.info = realInfo;
});

let ipCounter = 0;
function call(body: unknown, cookie?: string) {
  return POST({
    request: new Request("https://hackathon.example/api/auth", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": `10.9.0.${++ipCounter % 250}`,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  });
}
const lastCode = () => /\b(\d{6})\b/.exec(mails[mails.length - 1] ?? "")?.[1] ?? "";
const cookieOf = (res: Response) => (res.headers.get("set-cookie") ?? "").split(";")[0];
const email = `ada.${Date.now()}@example.com`;
const password = "correct horse battery";

describe("/api/auth", () => {
  let cookie = "";

  it("registers with a name, email and password, and needs the emailed code", async () => {
    const res = await call({ action: "register", name: "Ada", email, password, acceptTerms: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ needsVerification: true });
    expect(res.headers.get("set-cookie")).toBeNull(); // no session before the code
    expect(lastCode()).toMatch(/^\d{6}$/);
  });

  it("refuses a wrong code, then signs in with the right one", async () => {
    // The password chosen at sign-up is needed too: the code alone proves
    // the inbox, not who chose the password.
    expect(
      (await call({ action: "verify", email, code: lastCode(), password: "not it at all!" }))
        .status,
    ).toBe(401);
    const wrong = await call({
      action: "verify",
      email,
      code: "000000" === lastCode() ? "111111" : "000000",
    });
    expect(wrong.status).toBe(400);
    const res = await call({ action: "verify", email, code: lastCode(), password });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: { email: string; emailVerified: boolean } };
    expect(body.user.emailVerified).toBe(true);
    cookie = cookieOf(res);
    expect(cookie).toContain("dsh_session=");
    expect(res.headers.get("set-cookie")).toContain("HttpOnly");
    // A code works once.
    expect((await call({ action: "verify", email, code: lastCode(), password })).status).toBe(400);
  });

  it("knows who is signed in", async () => {
    const me = await GET({
      request: new Request("https://hackathon.example/api/auth", { headers: { cookie } }),
    });
    expect(((await me.json()) as { user: { email: string } }).user.email).toBe(email);
    const anon = await GET({ request: new Request("https://hackathon.example/api/auth") });
    expect(((await anon.json()) as { user: unknown }).user).toBeNull();
  });

  it("refuses a second account for the same email", async () => {
    const res = await call({ action: "register", name: "Eve", email, password, acceptTerms: true });
    expect(res.status).toBe(409);
  });

  it("signs in with the password and refuses a wrong one", async () => {
    expect((await call({ action: "login", email, password: "not the password" })).status).toBe(401);
    const res = await call({ action: "login", email: email.toUpperCase(), password });
    expect(res.status).toBe(200);
    expect(cookieOf(res)).toContain("dsh_session=");
  });

  it("saves a profile, and shows it publicly without the email", async () => {
    const res = await call(
      { action: "profile", profile: { headline: "Solidity dev", skills: ["solidity", "react"] } },
      cookie,
    );
    const body = (await res.json()) as { user: { id: string; profile: { skills: string[] } } };
    expect(body.user.profile.skills).toEqual(["solidity", "react"]);
    const pub = await GET({
      request: new Request(`https://hackathon.example/api/auth?user=${body.user.id}`),
    });
    const text = await pub.text();
    expect(text).toContain("Solidity dev");
    expect(text).not.toContain(email);
  });

  it("refuses profile changes without a session", async () => {
    expect((await call({ action: "profile", profile: { headline: "x" } })).status).toBe(401);
  });

  it("resets the password by emailed code and ends older sessions", async () => {
    const forgot = await call({ action: "forgot", email });
    expect(forgot.status).toBe(200);
    const res = await call({
      action: "reset",
      email,
      code: lastCode(),
      password: "a new long passphrase",
    });
    expect(res.status).toBe(200);
    const old = await GET({
      request: new Request("https://hackathon.example/api/auth", { headers: { cookie } }),
    });
    expect(((await old.json()) as { user: unknown }).user).toBeNull();
    expect((await call({ action: "login", email, password })).status).toBe(401);
    expect((await call({ action: "login", email, password: "a new long passphrase" })).status).toBe(
      200,
    );
  });

  it("answers 'forgot' the same way for an unknown email", async () => {
    const res = await call({ action: "forgot", email: "nobody.here@example.com" });
    expect(res.status).toBe(200);
  });

  it("signs out", async () => {
    const login = await call({ action: "login", email, password: "a new long passphrase" });
    const c = cookieOf(login);
    await call({ action: "logout" }, c);
    const me = await GET({
      request: new Request("https://hackathon.example/api/auth", { headers: { cookie: c } }),
    });
    expect(((await me.json()) as { user: unknown }).user).toBeNull();
  });
});

describe("registration needs the terms accepted", () => {
  it("says so in plain words", async () => {
    const res = await call({
      action: "register",
      name: "Lin",
      email: `lin.${Date.now()}@example.com`,
      password: "a perfectly fine passphrase",
      acceptTerms: false,
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("Accept the terms to continue.");
  });
});

describe("codes and sign-ups under attack", () => {
  it("counts parallel wrong guesses: at most 5 are judged per code", async () => {
    const victim = `victim.${Date.now()}@example.com`;
    const pw = "victim's long passphrase";
    await call({ action: "register", name: "Vic", email: victim, password: pw, acceptTerms: true });
    const real = lastCode();
    const guesses = Array.from({ length: 40 }, (_, i) => String(i).padStart(6, "0")).filter(
      (g) => g !== real,
    );
    const answers = await Promise.all(
      guesses.map(async (g) => {
        const r = await call({ action: "verify", email: victim, code: g, password: pw });
        return ((await r.json()) as { error?: string }).error ?? "";
      }),
    );
    const judged = answers.filter((a) => a === "That code isn't right.").length;
    expect(judged).toBeLessThanOrEqual(5);
    // The real code is now locked out too: ask for a new one.
    const late = await call({ action: "verify", email: victim, code: real, password: pw });
    expect(late.status).toBe(400);
  });

  it("does not let a second sign-up replace a pending sign-up's password", async () => {
    const owner = `owner.${Date.now()}@example.com`;
    await call({
      action: "register",
      name: "Own",
      email: owner,
      password: "owner passphrase 1",
      acceptTerms: true,
    });
    const hijack = await call({
      action: "register",
      name: "Mallory",
      email: owner,
      password: "attacker passphrase",
      acceptTerms: true,
    });
    expect(hijack.status).toBe(409);
    // The owner signing up again with their own password just gets a code.
    const again = await call({
      action: "register",
      name: "Own",
      email: owner,
      password: "owner passphrase 1",
      acceptTerms: true,
    });
    expect(again.status).toBe(200);
  });

  it("puts no requester-chosen text in code emails", async () => {
    const e = `named.${Date.now()}@example.com`;
    await call({
      action: "register",
      name: "Click evil.example now",
      email: e,
      password: "a fine passphrase",
      acceptTerms: true,
    });
    expect(mails[mails.length - 1]).not.toContain("evil.example");
  });
});
