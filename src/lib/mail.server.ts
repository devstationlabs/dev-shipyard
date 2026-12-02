// No name or other text a requester chose goes into these emails: anyone can
// ask for a code to any address, so the message must be one we wrote.
//
// Email from the console: verification and password-reset codes for
// DevStation Hackathons accounts.
//
// Resend over HTTPS, as the runner does (services/runner/src/mail.ts): no mail
// server to run, and mail from a verified domain rather than a fresh IP that
// lands in spam. Without RESEND_API_KEY nothing is sent and the caller is told
// so. Only on a developer's machine (never on a deployment, see deployed.ts)
// is the message printed to the server log instead, so accounts can be tried
// locally: a code in a production log would let anyone who reads it sign in.

import { deployed } from "./deployed.server";

export interface MailResult {
  ok: boolean;
  reason?: "not_configured" | "failed";
}

const ENDPOINT = "https://api.resend.com/emails";

export function mailConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!env.RESEND_API_KEY || !deployed(env);
}

export async function sendMail(
  message: { to: string; subject: string; text: string; html?: string },
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<MailResult> {
  const key = env.RESEND_API_KEY ?? "";
  if (!key) {
    if (!deployed(env)) {
      console.info(`[devstation] mail to ${message.to}: ${message.subject}\n${message.text}`);
      return { ok: true };
    }
    return { ok: false, reason: "not_configured" };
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
  const text = `Hello,\n\nUse this code to ${what}:\n\n${code}\n\nIt expires in 10 minutes. If you didn't ask for it, ignore this email.\n\nDevStation Hackathons\nhttps://hackathon.devstation.online`;
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto;padding:24px;color:#111">
<p>Hello,</p><p>Use this code to ${what}:</p>
<p style="font-size:28px;font-weight:700;letter-spacing:6px;font-family:ui-monospace,monospace">${code}</p>
<p style="color:#555">It expires in 10 minutes. If you didn't ask for it, ignore this email.</p>
<p style="color:#555">DevStation Hackathons · <a href="https://hackathon.devstation.online">hackathon.devstation.online</a></p></div>`;
  return { subject, text, html };
}
