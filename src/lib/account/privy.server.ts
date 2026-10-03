import { createRemoteJWKSet, jwtVerify } from "jose";

const keys = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

/** Verify Privy's ES256 access token against its app JWKS, then read the
 * authoritative linked email using server-only Privy API credentials. */
export async function verifiedPrivyIdentity(token: string, appId: string, secret: string) {
  let jwks = keys.get(appId);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`https://api.privy.io/v1/apps/${encodeURIComponent(appId)}/jwks.json`), {
      cacheMaxAge: 60 * 60 * 1000,
      cooldownDuration: 10 * 60 * 1000,
    });
    keys.set(appId, jwks);
  }
  const { payload } = await jwtVerify(token, jwks, {
    typ: "JWT", algorithms: ["ES256"], issuer: "privy.io", audience: appId,
  });
  const did = payload.sub;
  if (!did || !/^did:privy:[A-Za-z0-9]+$/.test(did) || typeof payload.sid !== "string")
    throw new Error("Invalid Privy identity");

  const response = await fetch(`https://api.privy.io/v1/users/${encodeURIComponent(did)}`, {
    headers: {
      authorization: `Basic ${Buffer.from(`${appId}:${secret}`).toString("base64")}`,
      "privy-app-id": appId,
      accept: "application/json",
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Privy identity is unavailable");
  const identity = await response.json() as {
    id?: unknown;
    linked_accounts?: Array<{ type?: unknown; verified_at?: unknown; address?: unknown; email?: unknown }>;
  };
  if (identity.id !== did || !Array.isArray(identity.linked_accounts)) throw new Error("Privy identity mismatch");
  const verified = identity.linked_accounts.find((linked) =>
    (linked.type === "email" || linked.type === "google_oauth") &&
    typeof linked.verified_at === "number" && linked.verified_at > 0,
  );
  const email = verified?.type === "email" ? verified.address : verified?.email;
  if (typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new Error("Privy account has no verified email");
  return { did, email: email.toLowerCase() };
}
