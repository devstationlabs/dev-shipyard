import { createFileRoute } from "@tanstack/react-router";
import {
  claimCookieHeader,
  claimsOf,
  clearedClaimCookie,
  withOwner,
} from "@/lib/coding-agent/claims.server";
import { accountAddress } from "@/lib/auth/account.server";
import { admit, WAITLISTED } from "@/lib/access/members.server";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { hasSessionSecret } from "@/lib/session-secret.server";
import { currentUser } from "@/lib/users/session.server";

// The Coding Agent's session, from the DevStation account session.
//
// POST: the account signed in on this host (lib/users, the same accounts as
// hackathon.devstation.online) is sealed into the agent's cookie, owned by
// accountAddress(email), once the account has access to the agent
// (lib/access/members.server.ts); otherwise it is on the waitlist and the
// reply says its place. Called at sign-in and every few minutes while the
// agent is open (hooks/useAuth.ts), so it follows the account session.
// DELETE: clears it.

const LIMIT = 60;
const WINDOW_MS = 10 * 60 * 1000;

function json(body: unknown, status: number, cookie?: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...(cookie ? { "set-cookie": cookie } : {}),
    },
  });
}

export const Route = createFileRoute("/api/agent/session")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!hasSessionSecret()) {
          return json(
            { ok: false, reason: "not_configured", message: "Sign-in is not set up here yet." },
            503,
          );
        }
        if (!checkRateLimit(`agent-session:${clientKeyFromRequest(request)}`, LIMIT, WINDOW_MS)) {
          return json(
            {
              ok: false,
              reason: "rate_limited",
              message: "Too many requests. Wait a few minutes.",
            },
            429,
          );
        }
        const user = await currentUser(request).catch(() => null);
        if (!user) {
          return json(
            { ok: false, reason: "not_signed_in", message: "Sign in to use the Coding Agent." },
            401,
            clearedClaimCookie(),
          );
        }
        if (!user.emailVerified) {
          return json(
            {
              ok: false,
              reason: "email_unconfirmed",
              message: "Confirm your email first: enter the code we sent you.",
            },
            403,
            clearedClaimCookie(),
          );
        }
        const email = user.email.trim().toLowerCase();
        const owner = accountAddress(email);
        // Over the limit, or while the agent is closed, a new account waits on
        // the list (and one whose access was taken away loses its session).
        const gate = await admit(owner, email);
        if (gate.status === "waitlisted") {
          return json(
            { ok: false, ...WAITLISTED, place: gate.place, email },
            403,
            clearedClaimCookie(),
          );
        }
        return json(
          { ok: true, owner, admitted: gate.status === "admitted" },
          200,
          claimCookieHeader(withOwner(claimsOf(request), owner, email)),
        );
      },

      DELETE: () => json({ ok: true }, 200, clearedClaimCookie()),
    },
  },
});
