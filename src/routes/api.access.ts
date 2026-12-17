import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { verifyMessage } from "viem";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { trustedHosts } from "@/lib/request-host.server";
import {
  AGENT_AUTH_MESSAGE,
  AGENT_SIG_TTL_MS,
  agentStartMessage,
  issuedAtProblem,
  NONCE_PATTERN,
} from "@/lib/agent-access/request-auth";
import {
  CLAIM_COOKIE,
  claimCookieHeader,
  clearClaimCookieHeader,
  currentEpoch,
  grantOwner,
  openClaims,
  ownerOf,
  readCookie,
  revokeGrants,
  withOwner,
} from "@/lib/agent-access/claims.server";
import { NonceSet } from "@/lib/agent-access/nonces.server";
import { hasSessionSecret } from "@/lib/session-secret.server";

// One signature, once, for the endpoints that spend the operator's money.
//
// The alternative was a wallet prompt per request, which for a chat stream or
// a build-per-prompt loop is a prompt every few seconds. People learn to click
// through those without reading them, which is worse for security than asking
// once and meaning it.
//
// So: sign here, get an httpOnly cookie, and every cost-bearing route checks
// the cookie. The cookie carries the wallet, so a run's owner is a verified
// fact rather than a field the caller filled in.
//
// GET    → { granted, owner } for this browser's grant
// POST   { address, signature, issuedAt, domain, nonce } → issues the grant
// DELETE { wallet? } → signs out: clears the cookie and revokes every grant
//        issued so far for its wallet, copies included (claims.server.ts).
//        The page sends it when the wallet disconnects or the account
//        changes. With `wallet`, a grant for a different wallet (one signed
//        in since) is left alone.

const PER_IP_LIMIT = 30;
const SIGN_OUT_LIMIT = 60;
const WINDOW_MS = 60 * 60 * 1000;
const ADDRESS = /^0x[a-fA-F0-9]{40}$/;

const bodySchema = z.object({
  address: z.string().regex(ADDRESS),
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
  issuedAt: z.number().int().positive(),
  domain: z.string().min(1).max(253),
  nonce: z.string().regex(NONCE_PATTERN),
  // The network named in the message. Older pages sent none: Mainnet.
  chainId: z.union([z.literal(1983), z.literal(1990)]).optional(),
});

const signOutSchema = z.object({ wallet: z.string().regex(ADDRESS).optional() }).default({});

/** Nonces already redeemed, until their signature would have expired anyway
 *  (nonces.server.ts). */
const usedNonces = new NonceSet(AGENT_SIG_TTL_MS);

function fail(reason: string, message: string, status: number) {
  return Response.json({ ok: false, reason, message }, { status });
}

export const Route = createFileRoute("/api/access")({
  server: {
    handlers: {
      /** Whether this browser already holds a grant, so the UI can avoid
       *  asking for a signature it does not need. */
      GET: async ({ request }) => {
        const owner = await grantOwner(request.headers.get("cookie"));
        return Response.json({ ok: true, granted: !!owner, owner });
      },

      POST: async ({ request }) => {
        if (!checkRateLimit(`access:${clientKeyFromRequest(request)}`, PER_IP_LIMIT, WINDOW_MS)) {
          return fail("rate_limited", "Too many attempts. Try again later.", 429);
        }
        // Without a signing key no grant could be checked afterwards: say so
        // now rather than after the user has signed.
        if (!hasSessionSecret()) {
          return fail(
            "unavailable",
            "Wallet sign-in is unavailable on this deployment right now. The operator has been told.",
            503,
          );
        }
        const parsed = bodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail("invalid_body", "Malformed request.", 400);

        const { address, signature, issuedAt, domain, nonce, chainId } = parsed.data;
        const timing = issuedAtProblem(issuedAt);
        if (timing) return fail(timing, AGENT_AUTH_MESSAGE[timing], 401);
        // The message names the site it was signed for. A signature collected
        // by some other page for some other host is refused here.
        if (!trustedHosts(request).has(domain.toLowerCase())) {
          return fail("bad_signature", AGENT_AUTH_MESSAGE.bad_signature, 401);
        }

        const valid = await verifyMessage({
          address: address as `0x${string}`,
          message: agentStartMessage({ address, issuedAt, domain, nonce, chainId }),
          signature: signature as `0x${string}`,
        }).catch(() => false);
        if (!valid) return fail("bad_signature", AGENT_AUTH_MESSAGE.bad_signature, 401);
        if (!usedNonces.redeem(nonce, issuedAt))
          return fail("bad_signature", "That signature was already used.", 401);

        const wallet = address.toLowerCase();
        // The grant carries the wallet's current revocation epoch, read from
        // the store rather than a cache, so a sign-out a moment ago on
        // another instance does not leave the new grant already revoked.
        let epoch: number;
        try {
          epoch = await currentEpoch(wallet, { fresh: true });
        } catch {
          return fail(
            "unavailable",
            "Sign-in cannot be checked right now. Try again shortly.",
            503,
          );
        }

        // Keeps any job ids this browser already holds, so signing again after
        // an expiry does not orphan a run that is still going.
        const existing = openClaims(readCookie(request.headers.get("cookie"), CLAIM_COOKIE));
        let cookie: string;
        try {
          cookie = claimCookieHeader(withOwner(existing, wallet, epoch));
        } catch {
          return fail(
            "unavailable",
            "Wallet sign-in is unavailable on this deployment right now. The operator has been told.",
            503,
          );
        }
        return new Response(JSON.stringify({ ok: true, owner: wallet }), {
          status: 200,
          headers: { "content-type": "application/json", "set-cookie": cookie },
        });
      },

      DELETE: async ({ request }) => {
        if (
          !checkRateLimit(`access:out:${clientKeyFromRequest(request)}`, SIGN_OUT_LIMIT, WINDOW_MS)
        ) {
          return fail("rate_limited", "Too many attempts. Try again later.", 429);
        }
        const raw = await request.text().catch(() => "");
        let body: unknown = {};
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          return fail("invalid_body", "Malformed request.", 400);
        }
        const parsed = signOutSchema.safeParse(body);
        if (!parsed.success) return fail("invalid_body", "Malformed request.", 400);
        const named = parsed.data.wallet?.toLowerCase();

        // Signature and expiry only: a grant already revoked can still sign
        // its own browser out.
        const owner = ownerOf(openClaims(readCookie(request.headers.get("cookie"), CLAIM_COOKIE)));
        const wallet = owner?.toLowerCase() ?? null;
        if (named && wallet && wallet !== named) {
          // This browser has signed in with another wallet since: leave it.
          return Response.json({ ok: true, revoked: false });
        }
        let revoked = false;
        if (wallet) {
          try {
            revoked = (await revokeGrants(wallet)) !== null;
          } catch (err) {
            console.error("[devstation] grant revocation failed:", err);
          }
        }
        return new Response(JSON.stringify({ ok: true, revoked }), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "set-cookie": clearClaimCookieHeader(),
            "cache-control": "no-store",
          },
        });
      },
    },
  },
});
