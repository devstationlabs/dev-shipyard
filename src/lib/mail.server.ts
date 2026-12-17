// No name or other text a requester chose goes into these emails: anyone can
// ask for a code to any address, so the message must be one we wrote.
//
// Email from the console: verification and password-reset codes for
// DevStation Hackathons accounts.
//
// Resend over HTTPS: no mail server to run, and mail from a verified domain rather than a fresh IP that
// lands in spam. Without RESEND_API_KEY nothing is sent and the caller is told
// so. Only on a developer's machine (never on a deployment, see deployed.ts)
// is the message printed to the server log instead, so accounts can be tried
// locally: a code in a production log would let anyone who reads it sign in.

//
// Every message counts against today's mail quota (records/usage.server.ts:
// a global cap and a per-recipient cap, shared by every instance). Past
// either, or when the counter cannot be checked, nothing is sent: the quota
// fails closed, so a flood of sign-ups or comments cannot get DevStation's
// sending domain blocked. A message that could not be sent is given back.

import { deployed } from "./deployed.server";
import type { DocStore } from "./records/doc-store.server";
import { refundMailQuota, takeMailQuota } from "./records/usage.server";
import { PUBLIC_SITE_URL, ROOT_DOMAIN } from "./site-hosts";

export interface MailResult {
  ok: boolean;
  reason?: "not_configured" | "failed" | "limited";
  /** For "limited": whose cap was reached ("recipient": this address's
   *  today; "global": everyone's today, or the counter is unavailable). */
  limit?: "recipient" | "global";
  /** For "limited": what to tell the person. */
  message?: string;
}

const ENDPOINT = "https://api.resend.com/emails";

export function mailConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!env.RESEND_API_KEY || !deployed(env);
}

export async function sendMail(
  message: { to: string; subject: string; text: string; html?: string },
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
  /** The quota's store; looked up when left out (tests pass their own). */
  usage?: DocStore | null,
): Promise<MailResult> {
  const key = env.RESEND_API_KEY ?? "";
  if (!key && deployed(env)) return { ok: false, reason: "not_configured" };
  const quota = await takeMailQuota(message.to, usage);
  if (!quota.ok) {
    console.warn(`[devstation] mail not sent: today's ${quota.reason} mail limit`);
    return {
      ok: false,
      reason: "limited",
      limit: quota.reason === "ip" || quota.reason === "wallet" ? "recipient" : "global",
      message: quota.message,
    };
  }
  const result = await deliver(message, env, fetchImpl, key);
  if (!result.ok) await refundMailQuota(message.to, usage);
  return result;
}

async function deliver(
  message: { to: string; subject: string; text: string; html?: string },
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
  key: string,
): Promise<MailResult> {
  if (!key) {
    console.info(`[devstation] mail to ${message.to}: ${message.subject}\n${message.text}`);
    return { ok: true };
  }
  try {
    const res = await fetchImpl(ENDPOINT, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: env.MAIL_FROM ?? "DevStation Hackathons <noreply@devstation.online>",
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { ok: true };
    console.error(`[devstation] mail service answered ${res.status}`);
    return { ok: false, reason: "failed" };
  } catch (error) {
    console.error("[devstation] mail service unreachable:", error);
    return { ok: false, reason: "failed" };
  }
}

/** DevStation Hackathons' home, for links in emails: hackathon.<root> when
 *  the site runs on a root domain, otherwise the /hackathons pages of the
 *  single public host (e.g. devstation.qie.digital/hackathons). */
export const HACKATHON_SITE = ROOT_DOMAIN
  ? `https://hackathon.${ROOT_DOMAIN}`
  : `${PUBLIC_SITE_URL}/hackathons`;

/** A six-digit code message, as text and simple HTML. */
export function codeMessage(
  code: string,
  purpose: "verify" | "reset",
): { subject: string; text: string; html: string } {
  const what =
    purpose === "verify"
      ? "confirm your email for DevStation Hackathons"
      : "reset your DevStation Hackathons password";
  const subject =
    purpose === "verify"
      ? `${code} is your DevStation Hackathons code`
      : `${code} resets your DevStation Hackathons password`;
  const text = `Hello,\n\nUse this code to ${what}:\n\n${code}\n\nIt expires in 10 minutes. If you didn't ask for it, ignore this email.\n\nDevStation Hackathons\n${HACKATHON_SITE}`;
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px;color:#111">
<p>Hello,</p><p>Use this code to ${what}:</p>
<p style="font-size:28px;font-weight:700;letter-spacing:6px;font-family:ui-monospace,monospace">${code}</p>
<p style="color:#555">It expires in 10 minutes. If you didn't ask for it, ignore this email.</p>
<p style="color:#555">DevStation Hackathons · <a href="${HACKATHON_SITE}">${HACKATHON_SITE.replace("https://", "")}</a></p></div>`;
  return { subject, text, html };
}

/**
 * Someone tried to sign up with an address that already has an account (or a
 * sign-up waiting to be confirmed). The sign-up form answers exactly as for a
 * new address, so it does not say who has an account; the address's owner
 * hears about it here instead of getting a code. Fixed text only.
 */
export function signUpNoticeMessage(state: "account" | "pending"): {
  subject: string;
  text: string;
} {
  const what =
    state === "account"
      ? `You already have an account with this address. Sign in at ${HACKATHON_SITE}/signin, or if you have forgotten your password, reset it at ${HACKATHON_SITE}/forgot.`
      : `A sign-up with this address is already waiting to be confirmed. If you started it, enter the code we sent then, or sign in with the password you chose to get a new code. If you don't remember that password, use ${HACKATHON_SITE}/forgot to set a new one.`;
  return {
    subject: "Someone tried to sign up to DevStation Hackathons with your email",
    text: `Hello,\n\nSomeone (maybe you) just tried to create a DevStation Hackathons account with this email address.\n\n${what}\n\nIf it wasn't you, you can ignore this email: nothing has changed.\n\nDevStation Hackathons\n${HACKATHON_SITE}`,
  };
}

/**
 * A new comment on someone's project: fixed text and a link only. Nothing a
 * commenter wrote (not their words, not their name) goes into the email, so
 * the comment box cannot be used to send people mail from DevStation. The
 * title is the project owner's own.
 */
export function commentNoticeMessage(
  projectTitle: string,
  projectId: string,
): { subject: string; text: string } {
  const title = projectTitle.replace(/\s+/g, " ").trim().slice(0, 120);
  return {
    subject: `New comment on your project ${title}`,
    text: `Hello,\n\nThere's a new comment on your project ${title}.\n\nRead it at ${HACKATHON_SITE}/p/${projectId}\n\nDevStation Hackathons\n${HACKATHON_SITE}`,
  };
}
