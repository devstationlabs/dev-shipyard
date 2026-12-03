import { createHash } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { grantedOwner } from "@/lib/accounts.server";
import { hasSessionSecret } from "@/lib/session-secret.server";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import {
  codeMessage,
  mailConfigured,
  sendMail,
  signUpNoticeMessage,
  type MailResult,
} from "@/lib/mail.server";
import {
  SESSION_TTL_MS,
  afterFailedLogin,
  afterGoodLogin,
  applyProfile,
  emptyProfile,
  isLocked,
  networkOf,
  normaliseEmail,
  passwordProblem,
  profileSchema,
  publicView,
  registerSchema,
  selfView,
  validEmail,
  type CodePurpose,
  type User,
} from "@/lib/users/model";
import { dummyHash, hashPassword, verifyPassword } from "@/lib/users/password.server";
import {
  clearSessionCookie,
  currentUser,
  readSessionToken,
  sessionCookie,
} from "@/lib/users/session.server";
import {
  DeletionPaused,
  deleteAccountData,
  deletionBlocker,
} from "@/lib/hackathons/account-deletion.server";
import { hackathonStore } from "@/lib/hackathons/store.server";
import { clearedClaimCookie } from "@/lib/coding-agent/claims.server";
import { claimEmailInvites } from "@/lib/hackathons/teams.server";
import {
  EmailTakenError,
  newCode,
  newUserId,
  userStore,
  type UserStore,
} from "@/lib/users/store.server";

// Accounts for DevStation Hackathons (lib/users has the rules).
//
// GET  /api/auth             -> { user, mailReady }   the signed-in person
// GET  /api/auth?user=<id>   -> { profile }           anyone's public profile
// POST /api/auth { action }  register | verify | resend | login | logout |
//                            forgot | reset | profile | link-wallet |
//                            unlink-wallet | delete-account
//
// { action: "delete-account", password, confirm: "DELETE" } -> { ok, deleted }
//   signed in; the current password is needed too, so a stolen session
//   cannot wipe the account. Removes the account's hackathon data
//   (lib/hackathons/account-deletion.server.ts says what goes and what is
//   kept), tombstones the account, frees its email and wallet, ends its
//   sessions and clears the cookie. 409 when the person is the only
//   organiser of a published event.
//
// Registration is a name, an email and a password; the email is proved with
// a six-digit code before the account can do anything. A wallet is optional:
// linking one (proved by the wallet sign-in at /api/access) lets prizes be
// paid to it and deploys be credited to it.
//
// Nothing here says whether an address has an account. Signing up with an
// address that has one answers like a new sign-up (its owner is emailed a
// notice instead of a code); "verify" and "reset" give one answer for every
// failure, an unknown address included; a paused sign-in answers like a
// wrong password; and resending or asking for a reset answers the same either
// way. A code is checked (and spent) before the password that goes with it,
// so "verify" cannot be used to guess passwords, and a wrong password there
// counts like one at sign-in. Wrong passwords pause sign-in per client
// network and, after many more, everywhere (users/model.ts).

const HOUR = 60 * 60_000;
/** An unconfirmed sign-up older than this may be replaced by a new one. */
const UNCONFIRMED_TTL_MS = 24 * HOUR;

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("register") }).passthrough(),
  z.object({
    action: z.literal("verify"),
    email: z.string().max(254),
    code: z.string().max(12),
    password: z.string().max(300),
  }),
  z.object({
    action: z.literal("resend"),
    email: z.string().max(254),
    purpose: z.enum(["verify", "reset"]).default("verify"),
  }),
  z.object({
    action: z.literal("login"),
    email: z.string().max(254),
    password: z.string().max(300),
  }),
  z.object({ action: z.literal("logout") }),
  z.object({ action: z.literal("forgot"), email: z.string().max(254) }),
  z.object({
    action: z.literal("reset"),
    email: z.string().max(254),
    code: z.string().max(12),
    password: z.string().max(300),
  }),
  z.object({ action: z.literal("profile"), profile: z.unknown() }),
  z.object({ action: z.literal("link-wallet") }),
  z.object({ action: z.literal("unlink-wallet") }),
  z.object({
    action: z.literal("delete-account"),
    password: z.string().max(300),
    confirm: z.string().max(20),
  }),
]);

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  Response.json({ error, ...extra }, { status });

function signedIn(user: User, token: string, body: Record<string, unknown> = {}): Response {
  return Response.json(
    { user: selfView(user), ...body },
    { headers: { "set-cookie": sessionCookie(token, Math.floor(SESSION_TTL_MS / 1000)) } },
  );
}

/** The one answer to every failed "verify": unknown address, an account
 *  already confirmed, no code, an expired, used or wrong code, too many
 *  guesses, or the wrong password. */
const VERIFY_FAILED = "That code and password didn't work. Check them, or ask for a new code.";
/** The one answer to every failed "reset". */
const RESET_FAILED = "That code didn't work. Check it, or ask for a new one.";
/** The one answer to a failed sign-in: wrong password, unknown address, or
 *  sign-in paused after too many wrong passwords. */
const LOGIN_FAILED =
  "Email or password is wrong. After several wrong tries, sign-in pauses for 15 minutes; you can also reset your password.";

const NO_MAIL = "Email isn't set up on this deployment yet, so codes can't be sent.";

/** A client's network (networkOf), hashed: what wrong passwords are counted
 *  against besides the account as a whole. */
const clientBucket = (ip: string) =>
  createHash("sha256")
    .update(`login-bucket:${networkOf(ip)}`)
    .digest("hex")
    .slice(0, 16);

/** What a failed send means for the person asking. A cap on this one address
 *  is not said when `quiet` (the answer must not differ between addresses
 *  with and without an account); everything else is about the deployment,
 *  the same for every address. */
function mailProblem(sent: MailResult, quiet: boolean): Response | null {
  if (sent.ok) return null;
  if (sent.reason === "limited") {
    if (quiet && sent.limit === "recipient") return null;
    return fail(429, sent.message ?? "Too much email today. Try again tomorrow.");
  }
  return fail(
    503,
    sent.reason === "not_configured"
      ? NO_MAIL
      : "The code could not be sent just now. Try again in a minute.",
  );
}

/** Actions that send or check an emailed code. */
const CODE_ACTIONS: ReadonlySet<string> = new Set([
  "register",
  "verify",
  "resend",
  "forgot",
  "reset",
]);
/** Codes are keyed with SESSION_SECRET (users/store.server.ts). */
const CODES_UNAVAILABLE =
  "Email codes are unavailable on this deployment right now. The operator has been told.";

/**
 * Email a code. Null when it went out, or when nothing needed to go: a code
 * or notice went to the address in the last minute (the code sent then still
 * works), or the address has had its codes for today. When `quiet` (the
 * asker has not proved anything yet) those are not said, so the answer is the
 * same for an address without an account; after a right password they are.
 */
async function sendCode(
  store: UserStore,
  user: User,
  purpose: CodePurpose,
  now: number,
  quiet: boolean,
): Promise<Response | null> {
  // Codes are keyed with SESSION_SECRET: without it none could be checked.
  if (!hasSessionSecret()) return fail(503, CODES_UNAVAILABLE);
  const code = newCode();
  const stored = await store.putCode(user.email, purpose, code, now);
  if (stored === "too_soon") return null;
  if (stored === "too_many")
    return quiet ? null : fail(429, "Too many codes for this email today. Try again tomorrow.");
  return mailProblem(await sendMail({ to: user.email, ...codeMessage(code, purpose) }), quiet);
}

/** An address was just proved: invitations teams made to it while it had no
 *  confirmed account become this account's (teams.server.ts). */
async function claimInvites(user: User, now: number): Promise<void> {
  const hack = await hackathonStore();
  if (hack) await claimEmailInvites(hack, user, now);
}

/** Tell an address's owner that someone tried to sign up with it (at most
 *  once an hour). Never changes the answer to the sign-up. */
async function sendNotice(
  store: UserStore,
  email: string,
  state: "account" | "pending",
  now: number,
): Promise<void> {
  if (!(await store.takeNotice(email, now))) return;
  const sent = await sendMail({ to: email, ...signUpNoticeMessage(state) });
  if (!sent.ok) console.warn(`auth: sign-up notice not sent (${sent.reason})`);
}

/** Signing out ends the account session and the Coding Agent's session
 *  issued from it (lib/coding-agent/claims.server.ts). */
function signedOutHeaders(): Headers {
  const headers = new Headers();
  headers.append("set-cookie", clearSessionCookie());
  headers.append("set-cookie", clearedClaimCookie());
  return headers;
}

export const Route = createFileRoute("/api/auth")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const id = url.searchParams.get("user");
        if (id) {
          const store = await userStore();
          const user = store ? await store.byId(id) : null;
          if (!user || !user.emailVerified) return fail(404, "No such person.");
          return Response.json({ profile: publicView(user) });
        }
        const user = await currentUser(request);
        return Response.json(
          { user: user ? selfView(user) : null, mailReady: mailConfigured() },
          { headers: { "cache-control": "no-store" } },
        );
      },

      POST: async ({ request }) => {
        const store = await userStore();
        if (!store) return fail(503, "Accounts are not available on this deployment.");
        const ip = clientKeyFromRequest(request);
        if (!checkRateLimit(`auth:${ip}`, 60, 15 * 60_000)) {
          return fail(429, "Too many attempts. Wait a few minutes and try again.");
        }
        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return fail(400, "Send JSON.");
        }
        const parsed = actionSchema.safeParse(body);
        if (!parsed.success) return fail(400, "That request could not be read.");
        const now = Date.now();
        const input = parsed.data;

        if (CODE_ACTIONS.has(input.action) && !hasSessionSecret()) {
          return fail(503, CODES_UNAVAILABLE);
        }

        switch (input.action) {
          case "register": {
            if (!checkRateLimit(`auth-register:${ip}`, 10, HOUR)) {
              return fail(429, "Too many sign-ups from here. Try again later.");
            }
            const r = registerSchema.safeParse(body);
            if (!r.success) return fail(400, r.error.issues[0]?.message ?? "Check the form.");
            const email = normaliseEmail(r.data.email);
            if (!validEmail(email)) return fail(400, "Enter a valid email address.");
            const problem = passwordProblem(r.data.password, email);
            if (problem) return fail(400, problem);
            if (!mailConfigured()) return fail(503, NO_MAIL);
            // The same answer whether or not the address has an account.
            const checkInbox = () => Response.json({ needsVerification: true, email });
            const passwordHash = await hashPassword(r.data.password);
            const existing = await store.byEmail(email);
            let user: User;
            if (existing?.emailVerified) {
              // Its owner hears about it; the asker learns nothing.
              await sendNotice(store, email, "account", now);
              return checkInbox();
            } else if (existing) {
              // Not confirmed yet. The same person signing up again (same
              // password) gets a new code. Anyone else may not replace the
              // password of a sign-up in progress: confirming would then hand
              // the account to them. A sign-up left unconfirmed for a day is
              // stale and may be replaced; the address's owner can also claim
              // it at any time with "Forgot password" (a code to the inbox).
              const same = await verifyPassword(r.data.password, existing.passwordHash);
              if (same) {
                user = existing;
              } else if (now - existing.createdAt > UNCONFIRMED_TTL_MS) {
                user = await store.update(existing.id, (u) => ({
                  ...u,
                  name: r.data.name,
                  passwordHash,
                  createdAt: now,
                  updatedAt: now,
                  sessionEpoch: u.sessionEpoch + 1,
                }));
              } else {
                await sendNotice(store, email, "pending", now);
                return checkInbox();
              }
            } else {
              try {
                user = await store.create({
                  id: newUserId(),
                  email,
                  emailVerified: false,
                  name: r.data.name,
                  passwordHash,
                  createdAt: now,
                  updatedAt: now,
                  profile: emptyProfile(),
                  sessionEpoch: 1,
                });
              } catch (error) {
                if (error instanceof EmailTakenError) {
                  // Someone signed up with it a moment ago.
                  await sendNotice(store, email, "pending", now);
                  return checkInbox();
                }
                throw error;
              }
            }
            const problemSending = await sendCode(store, user, "verify", now, true);
            if (problemSending) return problemSending;
            return checkInbox();
          }

          case "verify": {
            const email = normaliseEmail(input.email);
            const user = await store.byEmail(email);
            const from = clientBucket(ip);
            // Only a sign-up waiting to be confirmed can be: an account that
            // is confirmed already answers like an unknown address.
            if (!user || user.emailVerified || isLocked(user, now, from)) {
              return fail(400, VERIFY_FAILED);
            }
            // The code first, spent (or counted) in one atomic write: a
            // password is only ever checked behind a right code, so this
            // cannot be used to guess passwords.
            if ((await store.spendCode(email, "verify", input.code.trim(), now)) !== "ok") {
              return fail(400, VERIFY_FAILED);
            }
            // The code proves the inbox; the password proves this is the
            // person who chose it. Without it, someone who registered the
            // address first could have its owner confirm their password. A
            // wrong one counts like one at sign-in.
            if (!(await verifyPassword(input.password, user.passwordHash))) {
              await store.update(user.id, (u) => afterFailedLogin(u, now, from));
              return fail(400, VERIFY_FAILED);
            }
            const verified = await store.update(user.id, (u) => ({
              ...u,
              emailVerified: true,
              updatedAt: now,
            }));
            await claimInvites(verified, now);
            return signedIn(verified, await store.startSession(verified, now));
          }

          case "resend": {
            if (!checkRateLimit(`auth-resend:${ip}`, 10, HOUR)) {
              return fail(429, "Too many codes requested. Try again later.");
            }
            if (!mailConfigured()) return fail(503, NO_MAIL);
            const user = await store.byEmail(input.email);
            // Same answer whether or not there is an account.
            if (user && (input.purpose === "reset" || !user.emailVerified)) {
              const problem = await sendCode(store, user, input.purpose, now, true);
              if (problem) return problem;
            }
            return Response.json({ ok: true });
          }

          case "login": {
            const email = normaliseEmail(input.email);
            if (!checkRateLimit(`auth-login:${email}`, 20, HOUR)) {
              return fail(429, "Too many sign-in attempts for this account. Try again later.");
            }
            const user = await store.byEmail(email);
            const from = clientBucket(ip);
            // Unknown, paused and wrong all answer alike, after as long.
            if (!user || isLocked(user, now, from)) {
              await verifyPassword(input.password, await dummyHash());
              return fail(401, LOGIN_FAILED);
            }
            if (!(await verifyPassword(input.password, user.passwordHash))) {
              await store.update(user.id, (u) => afterFailedLogin(u, now, from));
              return fail(401, LOGIN_FAILED);
            }
            const fresh = await store.update(user.id, (u) => afterGoodLogin(u, from));
            if (!fresh.emailVerified) {
              const problem = await sendCode(store, fresh, "verify", now, false);
              if (problem) return problem;
              return Response.json({ needsVerification: true, email });
            }
            return signedIn(fresh, await store.startSession(fresh, now));
          }

          case "logout": {
            const token = readSessionToken(request);
            if (token) await store.endSession(token);
            return Response.json({ ok: true }, { headers: signedOutHeaders() });
          }

          case "forgot": {
            if (!checkRateLimit(`auth-forgot:${ip}`, 10, HOUR)) {
              return fail(429, "Too many requests. Try again later.");
            }
            if (!mailConfigured()) return fail(503, NO_MAIL);
            const user = await store.byEmail(input.email);
            if (user) {
              const problem = await sendCode(store, user, "reset", now, true);
              if (problem) return problem;
            }
            // Same answer either way: this does not say who has an account.
            return Response.json({ ok: true });
          }

          case "reset": {
            const email = normaliseEmail(input.email);
            // Checked before anything about the address is looked up.
            const pwProblem = passwordProblem(input.password, email);
            if (pwProblem) return fail(400, pwProblem);
            const user = await store.byEmail(email);
            if (!user) return fail(400, RESET_FAILED);
            if ((await store.spendCode(email, "reset", input.code.trim(), now)) !== "ok") {
              return fail(400, RESET_FAILED);
            }
            const passwordHash = await hashPassword(input.password);
            // The code arrived by email, so the address is proved too; every
            // older session ends.
            const updated = await store.update(user.id, (u) => ({
              ...afterGoodLogin(u),
              passwordHash,
              emailVerified: true,
              updatedAt: now,
              sessionEpoch: u.sessionEpoch + 1,
            }));
            if (!user.emailVerified) await claimInvites(updated, now);
            return signedIn(updated, await store.startSession(updated, now));
          }
        }

        // Everything below needs a signed-in, verified account.
        const me = await currentUser(request, now);
        if (!me || !me.emailVerified) return fail(401, "Sign in first.");

        switch (input.action) {
          case "profile": {
            const p = profileSchema.safeParse(input.profile);
            if (!p.success) return fail(400, p.error.issues[0]?.message ?? "Check the form.");
            const updated = await store.update(me.id, (u) => applyProfile(u, p.data, now));
            return Response.json({ user: selfView(updated) });
          }
          case "link-wallet": {
            const wallet = await grantedOwner(request);
            if (!wallet) return fail(401, "Sign in with the wallet first.");
            const updated = await store.linkWallet(me.id, wallet.toLowerCase(), now);
            if (!updated) return fail(409, "That wallet is linked to another account.");
            return Response.json({ user: selfView(updated) });
          }
          case "unlink-wallet": {
            const updated = await store.unlinkWallet(me.id);
            return Response.json({ user: selfView(updated) });
          }
          case "delete-account": {
            if (
              !checkRateLimit(`auth-delete:${me.id}`, 5, HOUR) ||
              !checkRateLimit(`auth-delete-ip:${ip}`, 10, HOUR)
            ) {
              return fail(429, "Too many attempts. Try again later.");
            }
            if (input.confirm !== "DELETE") return fail(400, "Type DELETE to confirm.");
            const from = clientBucket(ip);
            if (isLocked(me, now, from)) {
              return fail(429, "Too many wrong passwords. Try again in 15 minutes.");
            }
            // The password as well as the session: a stolen cookie alone
            // cannot delete anyone. Wrong guesses count like sign-in ones.
            if (!(await verifyPassword(input.password, me.passwordHash))) {
              await store.update(me.id, (u) => afterFailedLogin(u, now, from));
              return fail(401, "That password isn't right.", { reason: "wrong_password" });
            }
            const hack = await hackathonStore();
            // Without the hackathon records the account's projects and
            // entries could not be removed: refuse rather than leave them.
            if (!hack) return fail(503, "Account deletion is not available on this deployment.");
            const blocker = await deletionBlocker(hack, me.id);
            if (blocker) return fail(409, blocker);
            try {
              await deleteAccountData(hack, me.id, now);
            } catch (error) {
              // Out of time: what is done is kept, and asking again carries on.
              if (error instanceof DeletionPaused) return fail(error.status, error.message);
              console.error("auth: account deletion stopped part-way:", error);
              return fail(
                500,
                "Your account could not be fully deleted just now. It is still there; try again.",
              );
            }
            await store.remove(me.id, now);
            const token = readSessionToken(request);
            if (token) await store.endSession(token);
            const headers = signedOutHeaders();
            headers.set("cache-control", "no-store");
            return Response.json({ ok: true, deleted: true }, { headers });
          }
        }
        return fail(400, "Unknown action.");
      },
    },
  },
});
