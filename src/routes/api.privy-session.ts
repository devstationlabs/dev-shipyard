import { createFileRoute } from "@tanstack/react-router";
import { requestAccount, trustedDatabase } from "@/lib/account/server";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { verifiedPrivyIdentity } from "@/lib/account/privy.server";

/**
 * Exchange a verified Privy identity for the existing Supabase application
 * session. The one-to-one DID mapping keeps legacy project UUIDs and RLS
 * intact; a second Privy identity cannot silently claim an account.
 */
export const Route = createFileRoute("/api/privy-session")({ server: { handlers: {
  POST: async ({ request }) => {
    if (!checkRateLimit(`privy-session:${clientKeyFromRequest(request)}`, 20, 60_000))
      return Response.json({ error: "Too many sign-in attempts. Try again shortly." }, { status: 429 });
    const appId = process.env.PRIVY_APP_ID || import.meta.env.VITE_PRIVY_APP_ID;
    const secret = process.env.PRIVY_APP_SECRET;
    const db = trustedDatabase();
    const sessionHeaders = new Headers(request.headers);
    sessionHeaders.delete("authorization");
    const account = requestAccount(new Request(request.url, { method: "POST", headers: sessionHeaders }));
    if (!appId || !secret || !db || !account) return Response.json({ error: "Account sign-in is not configured" }, { status: 503 });
    const token = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9._-]+)$/)?.[1];
    if (!token) return Response.json({ error: "Sign in with Privy first" }, { status: 401 });

    try {
      const { did, email } = await verifiedPrivyIdentity(token, appId, secret);

      const { data: existing, error: lookupError } = await db.from("privy_identities")
        .select("user_id").eq("privy_did", did).maybeSingle();
      if (lookupError) return Response.json({ error: "Identity migration is not installed" }, { status: 503 });
      let accountEmail = email;
      if (existing) {
        const { data: prior, error } = await db.auth.admin.getUserById(existing.user_id);
        if (error || !prior.user?.email) return Response.json({ error: "Linked account is unavailable" }, { status: 409 });
        accountEmail = prior.user.email;
      }

      // Only a server holding the Supabase secret sees this single-use token.
      // Supabase sets its normal HttpOnly session cookies after verification.
      const { data: link, error: linkError } = await db.auth.admin.generateLink({ type: "magiclink", email: accountEmail });
      if (linkError || !link?.properties.hashed_token) return Response.json({ error: "Could not start the account session" }, { status: 502 });
      const { data: signedIn, error: signInError } = await account.client.auth.verifyOtp({
        token_hash: link.properties.hashed_token, type: "email",
      });
      if (signInError || !signedIn.user) return Response.json({ error: "Could not complete the account session" }, { status: 502 });

      if (existing && existing.user_id !== signedIn.user.id) return Response.json({ error: "Linked account changed" }, { status: 409 });
      if (!existing) {
        const { error: mappingError } = await db.from("privy_identities").insert({
          privy_did: did, user_id: signedIn.user.id,
        });
        if (mappingError) return Response.json({ error: "This account is already linked to another sign-in" }, { status: 409 });
      }
      const source = request.headers.get("cookie")?.match(/(?:^|;\s*)ds_source=([^;]+)/)?.[1] || "direct";
      const allowed = new Set(["qie", "zealy", "hackathon", "ambassador", "x", "discord", "linkedin", "direct", "other"]);
      await db.from("acquisition_attribution").upsert({ user_id: signedIn.user.id,
        source: allowed.has(source) ? source : "other" }, { onConflict: "user_id", ignoreDuplicates: true });
      return account.response(Response.json({ ok: true, userId: signedIn.user.id }, {
        headers: { "cache-control": "private, no-store" },
      }));
    } catch (error) {
      if (error instanceof Error && error.message === "Privy account has no verified email")
        return Response.json({ error: "Link a verified email or Google account in Privy to continue" }, { status: 403 });
      return Response.json({ error: "Privy sign-in could not be verified" }, { status: 401 });
    }
  },
} } });
