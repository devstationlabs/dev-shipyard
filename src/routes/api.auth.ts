import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { grantedOwner } from "@/lib/accounts.server";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { codeMessage, mailConfigured, sendMail } from "@/lib/mail.server";
import {
  CODE_RESEND_MS,
  SESSION_TTL_MS,
  afterFailedLogin,
  afterGoodLogin,
  applyProfile,
  emptyProfile,
  isLocked,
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

async function sendCode(
  store: UserStore,
  user: User,
  purpose: CodePurpose,
  now: number,
): Promise<Response | null> {
  const existing = await store.code(user.email);
  if (existing && existing.purpose === purpose && now - existing.sentAt < CODE_RESEND_MS) {
    return null; // a code went out moment ago: that one still works
  }
  const code = newCode();
  if (!(await store.putCode(user.email, purpose, code, now))) {
    return fail(429, "Too many codes for this email today. Try again tomorrow.");
  }
  const sent = await sendMail({ to: user.email, ...codeMessage(code, purpose) });
  if (!sent.ok) {
    return fail(
      503,
      sent.reason === "not_configured"
        ? "Email isn't set up on this deployment yet, so codes can't be sent."
        : "The code could not be sent just now. Try again in a minute.",
    );
  }
  return null;
}

async function checkAndSpend(
  store: UserStore,
  email: string,
  purpose: CodePurpose,
  code: string,
  now: number,
): Promise<Response | null> {
  // One atomic write checks the guess and spends or counts it (store.server).
  const result = await store.spendCode(email, purpose, code, now);
  if (result === "ok") return null;
  return fail(
    400,
    {
      none: "Ask for a new code first.",
      expired: "That code has expired. Ask for a new one.",
      too_many: "Too many wrong codes. Ask for a new one.",
      wrong: "That code isn't right.",
    }[result],
  );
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
            const passwordHash = await hashPassword(r.data.password);
            const existing = await store.byEmail(email);
            let user: User;
            if (existing?.emailVerified) {
              return fail(409, "An account with this email already exists. Sign in instead.");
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
                return fail(
                  409,
                  "A sign-up for this email is waiting to be confirmed. If it's yours, use Forgot password to set a new one.",
                );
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
                  return fail(409, "An account with this email already exists. Sign in instead.");
                }
                throw error;
              }
            }
            const problemSending = await sendCode(store, user, "verify", now);
            if (problemSending) return problemSending;
            return Response.json({ needsVerification: true, email });
          }

          case "verify": {
            const email = normaliseEmail(input.email);
            const user = await store.byEmail(email);
            if (!user) return fail(400, "Ask for a new code first.");
            // The code proves the inbox; the password proves this is the
            // person who chose it. Without it, someone who registered the
            // address first could have its owner confirm their password.
            if (!(await verifyPassword(input.password, user.passwordHash))) {
              return fail(401, "That isn't the password chosen at sign-up.");
            }
            const problem = await checkAndSpend(store, email, "verify", input.code.trim(), now);
            if (problem) return problem;
            const verified = await store.update(user.id, (u) => ({
              ...u,
              emailVerified: true,
              updatedAt: now,
            }));
            return signedIn(verified, await store.startSession(verified, now));
          }

          case "resend": {
            if (!checkRateLimit(`auth-resend:${ip}`, 10, HOUR)) {
              return fail(429, "Too many codes requested. Try again later.");
            }
            const user = await store.byEmail(input.email);
            // Same answer whether or not there is an account.
            if (user && (input.purpose === "reset" || !user.emailVerified)) {
              const problem = await sendCode(store, user, input.purpose, now);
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
            if (!user) {
              await verifyPassword(input.password, await dummyHash());
              return fail(401, "Email or password is wrong.");
            }
            if (isLocked(user, now)) {
              return fail(429, "Too many wrong passwords. Try again in 15 minutes, or reset it.");
            }
            if (!(await verifyPassword(input.password, user.passwordHash))) {
              await store.update(user.id, (u) => afterFailedLogin(u, now));
              return fail(401, "Email or password is wrong.");
            }
            const fresh = await store.update(user.id, afterGoodLogin);
            if (!fresh.emailVerified) {
              const problem = await sendCode(store, fresh, "verify", now);
              if (problem) return problem;
              return Response.json({ needsVerification: true, email });
            }
            return signedIn(fresh, await store.startSession(fresh, now));
          }

          case "logout": {
            const token = readSessionToken(request);
            if (token) await store.endSession(token);
            return Response.json({ ok: true }, { headers: { "set-cookie": clearSessionCookie() } });
          }

          case "forgot": {
            if (!checkRateLimit(`auth-forgot:${ip}`, 10, HOUR)) {
              return fail(429, "Too many requests. Try again later.");
            }
            const user = await store.byEmail(input.email);
            if (user) {
              const problem = await sendCode(store, user, "reset", now);
              if (problem) return problem;
            }
            // Same answer either way: this does not say who has an account.
            return Response.json({ ok: true });
          }

          case "reset": {
            const email = normaliseEmail(input.email);
            const user = await store.byEmail(email);
            if (!user) return fail(400, "Ask for a new code first.");
            const pwProblem = passwordProblem(input.password, email);
            if (pwProblem) return fail(400, pwProblem);
            const problem = await checkAndSpend(store, email, "reset", input.code.trim(), now);
            if (problem) return problem;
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
            const wallet = grantedOwner(request);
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
            if (isLocked(me, now)) {
              return fail(429, "Too many wrong passwords. Try again in 15 minutes.");
            }
            // The password as well as the session: a stolen cookie alone
            // cannot delete anyone. Wrong guesses count like sign-in ones.
            if (!(await verifyPassword(input.password, me.passwordHash))) {
              await store.update(me.id, (u) => afterFailedLogin(u, now));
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
            return Response.json(
              { ok: true, deleted: true },
              { headers: { "set-cookie": clearSessionCookie(), "cache-control": "no-store" } },
            );
          }
        }
        return fail(400, "Unknown action.");
      },
    },
  },
});
