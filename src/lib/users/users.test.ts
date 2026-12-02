import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  LOGIN_GLOBAL_MAX_FAILURES,
  LOGIN_MAX_FAILURES,
  afterFailedLogin,
  afterGoodLogin,
  checkCode,
  emptyProfile,
  isLocked,
  networkOf,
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

  it("pauses sign-in only from the client that guessed, until many more come from everywhere", () => {
    let u = { failures: 0 } as User;
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) u = afterFailedLogin(u, 1000, "attacker");
    expect(isLocked(u, 1001, "attacker")).toBe(true);
    // The owner, from their own network, is not locked out.
    expect(isLocked(u, 1001, "owner")).toBe(false);
    // A right password from the owner's network clears their count only.
    u = afterGoodLogin(u, "owner");
    expect(isLocked(u, 1001, "attacker")).toBe(true);
    // Guessing spread over many networks still pauses it everywhere.
    let spread = { failures: 0 } as User;
    for (let i = 0; i < LOGIN_GLOBAL_MAX_FAILURES; i++)
      spread = afterFailedLogin(spread, 1000 + i, `net-${i}`);
    expect(isLocked(spread, 2000, "owner")).toBe(true);
    expect(Object.keys(spread.failuresFrom ?? {}).length).toBeLessThanOrEqual(50);
    // A reset by emailed code clears everything.
    expect(isLocked(afterGoodLogin(spread), 2000, "owner")).toBe(false);
  });

  it("counts wrong passwords per network, not per address", () => {
    expect(networkOf("203.0.113.7")).toBe("203.0.113.0/24");
    expect(networkOf("203.0.113.200")).toBe(networkOf("203.0.113.7"));
    expect(networkOf("::ffff:203.0.113.9")).toBe("203.0.113.0/24");
    expect(networkOf("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(networkOf("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(networkOf("2001:db8:1:2::9")).toBe(networkOf("2001:db8:1:2:ffff::1"));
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
/** As if the last code to `address` went out over a minute ago. */
async function aMinuteLater(address: string) {
  const { docStore } = await import("@/lib/records/doc-store.server");
  const { createHash } = await import("node:crypto");
  const key = `code/${createHash("sha256").update(address.toLowerCase()).digest("hex")}`;
  await (await docStore("users"))!.update<{ lastSentAt?: number }>(key, (r) => ({
    ...r,
    lastSentAt: Date.now() - 61_000,
  }));
}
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
    const wrong = await call({
      action: "verify",
      email,
      code: "000000" === lastCode() ? "111111" : "000000",
      password,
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

  it("refuses a second account for the same email, without saying so", async () => {
    const before = mails.length;
    const res = await call({
      action: "register",
      name: "Eve",
      email,
      password: "eve's own passphrase",
      acceptTerms: true,
    });
    // The answer a new sign-up gets; the owner is told instead of sent a code.
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ needsVerification: true, email });
    expect(mails.length).toBe(before + 1);
    expect(mails[mails.length - 1]).toContain("tried to sign up");
    expect(mails[mails.length - 1]).not.toMatch(/\b\d{6}\b/);
    // Eve's password does not get in.
    expect((await call({ action: "login", email, password: "eve's own passphrase" })).status).toBe(
      401,
    );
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
    await aMinuteLater(email); // one code a minute to an address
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
    // One answer for every failure, so count what was judged in the store.
    expect(new Set(answers).size).toBe(1);
    const { userStore } = await import("./store.server");
    const rec = await (await userStore())!.code(victim);
    expect(rec?.codes?.verify?.attempts).toBeLessThanOrEqual(5);
    expect(rec?.dayWrong ?? 0).toBeLessThanOrEqual(5);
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
    // The same answer as any sign-up, but the pending password stands.
    expect(hijack.status).toBe(200);
    expect(
      (await call({ action: "login", email: owner, password: "attacker passphrase" })).status,
    ).toBe(401);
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

// --- no account oracles, no password guessing through "verify" -------------------

function callFrom(ip: string, body: unknown) {
  return POST({
    request: new Request("https://hackathon.example/api/auth", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify(body),
    }),
  });
}
const answer = async (res: Response) => ({ status: res.status, body: await res.json() });

/** A sign-up waiting for its code, and a confirmed account. */
async function pendingAndConfirmed(tag: string) {
  const { userStore, newUserId } = await import("./store.server");
  const users = (await userStore())!;
  const now = Date.now();
  const make = async (email: string, emailVerified: boolean) =>
    users.create({
      id: newUserId(),
      email,
      emailVerified,
      name: "Test",
      passwordHash: await hashPassword(password),
      createdAt: now,
      updatedAt: now,
      profile: emptyProfile(),
      sessionEpoch: 1,
    });
  const pending = await make(`pending.${tag}.${now}@example.com`, false);
  const confirmed = await make(`confirmed.${tag}.${now}@example.com`, true);
  return { users, pending, confirmed };
}

describe("no answer says whether an address has an account", () => {
  it("verify: unknown, confirmed, wrong code and wrong password all answer alike", async () => {
    const { users, pending, confirmed } = await pendingAndConfirmed("oracle");
    // A real code for each, so a wrong password is reached behind a right one.
    await users.putCode(pending.email, "verify", "424242", Date.now());
    await users.putCode(confirmed.email, "verify", "434343", Date.now());
    const tries = [
      { email: `nobody.${Date.now()}@example.com`, code: "424242", password },
      { email: confirmed.email, code: "434343", password }, // already confirmed
      { email: confirmed.email, code: "434343", password: "a wrong passphrase" },
      { email: pending.email, code: "000001", password }, // wrong code
      { email: pending.email, code: "424242", password: "a wrong passphrase" },
    ];
    const answers = [];
    for (const t of tries) answers.push(await answer(await call({ action: "verify", ...t })));
    for (const a of answers) expect(a).toEqual(answers[0]);
    expect(answers[0].status).toBe(400);
    // The confirmed account was never signed in through "verify".
    expect(answers.some((a) => "user" in a.body)).toBe(false);
  });

  it("verify spends the code before the password, and counts wrong passwords", async () => {
    const { users, pending } = await pendingAndConfirmed("guess");
    const from = "10.77.5.9";
    const t0 = Date.now();
    // A code at a time (one a minute), each spent by a wrong password.
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) {
      expect(await users.putCode(pending.email, "verify", "515151", t0 + i * 61_000)).toBe(
        "stored",
      );
      const r = await callFrom(from, {
        action: "verify",
        email: pending.email,
        code: "515151",
        password: `wrong passphrase ${i}`,
      });
      expect(r.status).toBe(400);
      // Spent: the same code does not work twice, even with the password.
      const again = await callFrom(from, {
        action: "verify",
        email: pending.email,
        code: "515151",
        password,
      });
      expect(again.status).toBe(400);
    }
    // Paused from that network: a fresh right code and the right password
    // are refused there too, while the person's own network is unaffected.
    await users.putCode(pending.email, "verify", "525252", t0 + 9 * 61_000);
    const paused = await callFrom("10.77.5.200", {
      action: "verify",
      email: pending.email,
      code: "525252",
      password,
    });
    expect(paused.status).toBe(400);
    const login = await callFrom("10.77.5.10", { action: "login", email: pending.email, password });
    expect(login.status).toBe(401);
    const elsewhere = await callFrom("192.0.2.44", {
      action: "verify",
      email: pending.email,
      code: "525252",
      password,
    });
    expect(elsewhere.status).toBe(200);
  });

  it("a paused sign-in answers like a wrong password, and stays paused", async () => {
    const { confirmed } = await pendingAndConfirmed("lock");
    const from = "10.66.1.1";
    const wrong = await answer(
      await callFrom(from, { action: "login", email: confirmed.email, password: "wrong one here" }),
    );
    for (let i = 1; i < LOGIN_MAX_FAILURES; i++)
      await callFrom(from, { action: "login", email: confirmed.email, password: "wrong one here" });
    const locked = await answer(
      await callFrom(from, { action: "login", email: confirmed.email, password }),
    );
    expect(locked).toEqual(wrong);
    const unknown = await answer(
      await callFrom(from, {
        action: "login",
        email: `nobody.${Date.now()}@example.com`,
        password,
      }),
    );
    expect(unknown).toEqual(wrong);
    // The attacker's network cannot lock the owner out from theirs.
    const owner = await callFrom("198.51.100.7", {
      action: "login",
      email: confirmed.email,
      password,
    });
    expect(owner.status).toBe(200);
  });

  it("reset: an unknown address answers like a wrong code", async () => {
    const { confirmed } = await pendingAndConfirmed("reset");
    const unknown = await answer(
      await call({
        action: "reset",
        email: `nobody.${Date.now()}@example.com`,
        code: "123456",
        password: "a new long passphrase",
      }),
    );
    const wrong = await answer(
      await call({
        action: "reset",
        email: confirmed.email,
        code: "123456",
        password: "a new long passphrase",
      }),
    );
    expect(unknown).toEqual(wrong);
    expect(unknown.status).toBe(400);
  });

  it("register: a pending sign-up answers like a new one, and its owner gets a notice", async () => {
    const { pending } = await pendingAndConfirmed("signup");
    const fresh = `fresh.${Date.now()}@example.com`;
    const a = await call({
      action: "register",
      name: "Someone",
      email: fresh,
      password: "another long passphrase",
      acceptTerms: true,
    });
    const before = mails.length;
    const b = await call({
      action: "register",
      name: "Someone",
      email: pending.email,
      password: "another long passphrase",
      acceptTerms: true,
    });
    expect(b.status).toBe(a.status);
    expect(Object.keys(await b.json())).toEqual(Object.keys(await a.json()));
    expect(mails.length).toBe(before + 1);
    expect(mails[mails.length - 1]).toContain("waiting to be confirmed");
    // At most one notice an hour.
    await call({
      action: "register",
      name: "Someone",
      email: pending.email,
      password: "another long passphrase",
      acceptTerms: true,
    });
    expect(mails.length).toBe(before + 1);
  });

  it("shows only the public profile for ?user=", async () => {
    const { confirmed } = await pendingAndConfirmed("profile");
    const res = await GET({
      request: new Request(`https://hackathon.example/api/auth?user=${confirmed.id}`),
    });
    const body = (await res.json()) as { profile: Record<string, unknown> };
    expect(Object.keys(body.profile).sort()).toEqual(["id", "name", "profile", "wallet"]);
    expect(JSON.stringify(body)).not.toContain(confirmed.email);
  });
});

describe("codes per purpose", () => {
  it("a reset code does not replace a sign-up code, and one code a minute goes out", async () => {
    const { users, pending } = await pendingAndConfirmed("purpose");
    const before = mails.length;
    expect((await call({ action: "resend", email: pending.email })).status).toBe(200);
    expect(mails.length).toBe(before + 1);
    const verifyCode = lastCode();
    // Within the minute nothing else goes out, whatever the purpose.
    expect((await call({ action: "forgot", email: pending.email })).status).toBe(200);
    expect(mails.length).toBe(before + 1);
    // A reset code a minute later leaves the sign-up code working.
    expect(await users.putCode(pending.email, "reset", "616161", Date.now() + 61_000)).toBe(
      "stored",
    );
    const rec = await users.code(pending.email);
    expect(Object.keys(rec?.codes ?? {}).sort()).toEqual(["reset", "verify"]);
    const ok = await call({ action: "verify", email: pending.email, code: verifyCode, password });
    expect(ok.status).toBe(200);
  });

  it("reads a code saved in the older single-code shape", async () => {
    const { users, pending } = await pendingAndConfirmed("legacy");
    const { docStore } = await import("@/lib/records/doc-store.server");
    const { hashCode } = await import("./store.server");
    const { createHash } = await import("node:crypto");
    const now = Date.now();
    const key = `code/${createHash("sha256").update(pending.email).digest("hex")}`;
    await (await docStore("users"))!.update(key, () => ({
      purpose: "verify",
      codeHash: hashCode("verify", pending.email, "717171"),
      expiresAt: now + 600_000,
      sentAt: now,
      attempts: 0,
    }));
    expect(await users.spendCode(pending.email, "verify", "717171", now)).toBe("ok");
    expect(await users.spendCode(pending.email, "verify", "717171", now)).toBe("expired");
  });
});
