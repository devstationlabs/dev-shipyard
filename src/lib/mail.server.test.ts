import { describe, expect, it, spyOn } from "bun:test";
import { mailConfigured, sendMail } from "./mail.server";
import { deployed } from "./deployed.server";

// A sign-in code must reach the person's inbox, or the person must be told it
// could not be sent. It must never be printed to a deployment's log, where
// anyone reading the log could use it.

const msg = { to: "someone@example.com", subject: "123456 is your code", text: "123456" };

describe("deployed", () => {
  it("knows Netlify, Vercel and Lambda even without NODE_ENV", () => {
    expect(deployed({ AWS_LAMBDA_FUNCTION_NAME: "server" })).toBe(true);
    expect(deployed({ NETLIFY: "true" })).toBe(true);
    expect(deployed({ SITE_ID: "abc" })).toBe(true);
    expect(deployed({ VERCEL: "1" })).toBe(true);
    expect(deployed({ NODE_ENV: "production" })).toBe(true);
    expect(deployed({ NODE_ENV: "development" })).toBe(false);
    expect(deployed({})).toBe(false);
  });
});

describe("sendMail without a Resend key", () => {
  it("on a deployment: refuses, says so, and logs nothing", async () => {
    const env = { AWS_LAMBDA_FUNCTION_NAME: "server" };
    const info = spyOn(console, "info");
    const r = await sendMail(msg, env);
    expect(r).toEqual({ ok: false, reason: "not_configured" });
    expect(info).not.toHaveBeenCalled();
    expect(mailConfigured(env)).toBe(false);
    info.mockRestore();
  });

  it("on a developer's machine: prints it instead", async () => {
    const info = spyOn(console, "info").mockImplementation(() => {});
    const r = await sendMail(msg, { NODE_ENV: "development" });
    expect(r.ok).toBe(true);
    expect(info).toHaveBeenCalled();
    info.mockRestore();
  });

  it("with a key: sends through Resend", async () => {
    let sent: { url: string; body: string } | null = null;
    const fake = (async (url: string, init: RequestInit) => {
      sent = { url, body: String(init.body) };
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const r = await sendMail(
      msg,
      { RESEND_API_KEY: "re_test", AWS_LAMBDA_FUNCTION_NAME: "server" },
      fake,
    );
    expect(r.ok).toBe(true);
    expect(sent!.url).toBe("https://api.resend.com/emails");
    expect(JSON.parse(sent!.body).to).toEqual(["someone@example.com"]);
  });
});

describe("today's mail quota", () => {
  it("stops at the per-recipient cap, gives back what was not sent, and fails closed", async () => {
    const { capsFor } = await import("./records/usage.server");
    expect(capsFor("mail", {}).global).toBe(2000);
    expect(capsFor("mail", { USAGE_CAP_MAIL_GLOBAL: "50" }).global).toBe(50);
    expect(capsFor("mail", { USAGE_CAP_MAIL_RECIPIENT: "3" }).perIp).toBe(3);

    const info = spyOn(console, "info").mockImplementation(() => {});
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const error = spyOn(console, "error").mockImplementation(() => {});
    const saved = process.env.USAGE_CAP_MAIL_RECIPIENT;
    process.env.USAGE_CAP_MAIL_RECIPIENT = "2";
    try {
      const to = `quota.${Date.now()}@example.com`;
      const dev = { NODE_ENV: "development" };
      expect((await sendMail({ ...msg, to }, dev)).ok).toBe(true);
      // A send that fails does not use up the address's allowance.
      const down = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
      expect((await sendMail({ ...msg, to }, { RESEND_API_KEY: "re_test" }, down)).ok).toBe(false);
      expect((await sendMail({ ...msg, to }, dev)).ok).toBe(true);
      const third = await sendMail({ ...msg, to: to.toUpperCase() }, dev);
      expect(third).toMatchObject({ ok: false, reason: "limited", limit: "recipient" });
      expect(third.message).toMatch(/address/);
      // Another address is unaffected.
      expect((await sendMail({ ...msg, to: `other.${to}` }, dev)).ok).toBe(true);
      // No counter, no mail.
      const closed = await sendMail({ ...msg, to: `closed.${to}` }, dev, fetch, null);
      expect(closed).toMatchObject({ ok: false, reason: "limited", limit: "global" });
    } finally {
      if (saved === undefined) delete process.env.USAGE_CAP_MAIL_RECIPIENT;
      else process.env.USAGE_CAP_MAIL_RECIPIENT = saved;
      info.mockRestore();
      warn.mockRestore();
      error.mockRestore();
    }
  });
});
