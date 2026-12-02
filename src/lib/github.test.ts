import { describe, expect, it } from "bun:test";
import { repoNameFrom } from "./github";

// GitHub rejects repo names with spaces, and a project name like "nova swap"
// is exactly what the App Builder produces from a prompt.
describe("repoNameFrom", () => {
  it("turns a prompt-derived project name into a valid repo name", () => {
    expect(repoNameFrom("nova swap")).toBe("nova-swap");
    expect(repoNameFrom("Tip Jar with a QIE amount input")).toBe("tip-jar-with-a-qie-amount-input");
  });

  it("strips characters GitHub will not accept", () => {
    expect(repoNameFrom("My App! (v2)")).toBe("my-app-v2");
    expect(repoNameFrom("  spaced  out  ")).toBe("spaced-out");
  });

  it("never returns a name that starts or ends with a separator", () => {
    for (const raw of ["--edge--", "...dots...", "-", "!!!"]) {
      const out = repoNameFrom(raw);
      expect(out.startsWith("-")).toBe(false);
      expect(out.endsWith("-")).toBe(false);
      expect(out.startsWith(".")).toBe(false);
      expect(out.length).toBeGreaterThan(0);
    }
  });

  it("falls back rather than producing an empty name", () => {
    expect(repoNameFrom("")).toBe("devstation-app");
    expect(repoNameFrom("!!!")).toBe("devstation-app");
  });

  it("stays within GitHub's length limit", () => {
    expect(repoNameFrom("a".repeat(200)).length).toBeLessThanOrEqual(90);
  });
});

describe("OAuth session sealing", () => {
  it("rejects a tampered session cookie", async () => {
    const { sealSession, openSession } = await import("./github-oauth.server");
    process.env.GITHUB_SESSION_SECRET = "test-secret-for-sealing";
    const sealed = sealSession("gho_realtoken");
    expect(openSession(sealed)).toBe("gho_realtoken");

    // A forged cookie must not hand the server somebody else's token: this is
    // what authorises pushing code to a GitHub account.
    const [payload] = sealed.split(".");
    expect(openSession(`${payload}.forgedsignature`)).toBeNull();
    expect(openSession("garbage")).toBeNull();
    expect(openSession(undefined)).toBeNull();
  });

  it("refuses an expired session", async () => {
    const { openSession } = await import("./github-oauth.server");
    const { createHmac } = await import("node:crypto");
    process.env.GITHUB_SESSION_SECRET = "test-secret-for-sealing";
    const payload = Buffer.from(
      JSON.stringify({ token: "gho_x", exp: Date.now() - 1000 }),
    ).toString("base64url");
    const mac = createHmac("sha256", "test-secret-for-sealing").update(payload).digest("base64url");
    expect(openSession(`${payload}.${mac}`)).toBeNull();
  });

  it("encrypts the token, and still reads a signed cookie from before", async () => {
    const { sealSession, openSession } = await import("./github-oauth.server");
    const { createHmac } = await import("node:crypto");
    // SESSION_SECRET wins over GITHUB_SESSION_SECRET; another test may set it.
    const savedSecret = process.env.SESSION_SECRET;
    delete process.env.SESSION_SECRET;
    process.env.GITHUB_SESSION_SECRET = "test-secret-for-sealing";
    const sealed = sealSession("gho_secrettoken");
    expect(sealed.startsWith("v2.")).toBe(true);
    expect(sealed).not.toContain(Buffer.from("gho_secrettoken").toString("base64url").slice(0, 8));
    expect(Buffer.from(sealed.split(".")[2], "base64url").toString("latin1")).not.toContain("gho_");
    // One flipped byte in the ciphertext: rejected.
    const parts = sealed.split(".");
    const body = Buffer.from(parts[2], "base64url");
    body[0] ^= 1;
    expect(openSession(`${parts[0]}.${parts[1]}.${body.toString("base64url")}`)).toBeNull();
    // A legacy (signed, unencrypted) cookie that has not expired still opens.
    const payload = Buffer.from(
      JSON.stringify({ token: "gho_old", exp: Date.now() + 60_000 }),
    ).toString("base64url");
    const mac = createHmac("sha256", "test-secret-for-sealing").update(payload).digest("base64url");
    expect(openSession(`${payload}.${mac}`)).toBe("gho_old");
    if (savedSecret !== undefined) process.env.SESSION_SECRET = savedSecret;
  });

  it("in production, no session secret means GitHub sign-in is off", async () => {
    const { githubConfig, sealSession } = await import("./github-oauth.server");
    const saved = { ...process.env };
    try {
      delete process.env.GITHUB_SESSION_SECRET;
      delete process.env.SESSION_SECRET;
      process.env.GITHUB_CLIENT_ID = "id";
      process.env.GITHUB_CLIENT_SECRET = "client-secret";
      process.env.NODE_ENV = "production";
      expect(githubConfig().configured).toBe(false);
      expect(() => sealSession("gho_x")).toThrow("SESSION_SECRET");
      process.env.SESSION_SECRET = "dedicated";
      expect(githubConfig().configured).toBe(true);
    } finally {
      process.env = saved;
    }
  });

  it("only accepts a state value it issued", async () => {
    const { newState, stateValid } = await import("./github-oauth.server");
    process.env.GITHUB_SESSION_SECRET = "test-secret-for-sealing";
    expect(stateValid(newState())).toBe(true);
    // Without this an attacker could complete a login of their choosing in the
    // victim's browser and have the victim's apps pushed to their account.
    expect(stateValid("attacker-chosen.value")).toBe(false);
    expect(stateValid(undefined)).toBe(false);
  });

  it("parses cookies without tripping on = inside a value", async () => {
    const { readCookie } = await import("./github-oauth.server");
    expect(readCookie("a=1; devstation_gh=abc.def==; b=2", "devstation_gh")).toBe("abc.def==");
    expect(readCookie(null, "devstation_gh")).toBeUndefined();
  });
});
