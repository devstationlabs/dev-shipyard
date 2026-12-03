import { randomBytes } from "node:crypto";
import { deployed } from "./deployed.server";

// The one secret that signs wallet grants (agent-access/claims.server.ts),
// keys the hackathon's sign-in codes and the wallet email codes
// (users/store.server.ts) and seals GitHub sessions (github-oauth.server.ts).
//
// On a deployment it must be set. It used to fall back to a random key per
// function instance: grants and codes then verified only on the instance that
// issued them, so sign-in failed at random, and nothing said why. Now a
// deployment without SESSION_SECRET refuses all three, with one clear line in
// the server log, rather than half-working.
//
// On a developer's machine and in tests (see deployed.server.ts), a missing
// secret still gets a per-process key, with a warning.

export class MissingSessionSecretError extends Error {
  constructor() {
    super(
      "SESSION_SECRET is not set on this deployment: wallet sign-in, sign-in codes and GitHub sessions are off.",
    );
    this.name = "MissingSessionSecretError";
  }
}

let localKey: string | null = null;
let lastLoggedAt = 0;

/** Whether a secret is available: SESSION_SECRET, or a local per-process
 *  key when this is not a deployment. Logs (as sessionSecret does) when it
 *  is not, so a refusal always leaves its reason in the server log. */
export function hasSessionSecret(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    sessionSecret(env);
    return true;
  } catch {
    return false;
  }
}

/**
 * The session secret. Throws MissingSessionSecretError on a deployment where
 * SESSION_SECRET is unset (logged at most once a minute per instance).
 */
export function sessionSecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.SESSION_SECRET;
  if (configured) return configured;
  if (deployed(env)) {
    const now = Date.now();
    if (now - lastLoggedAt > 60_000) {
      lastLoggedAt = now;
      console.error(
        "[devstation] SESSION_SECRET is not set on this deployment. Wallet grants, " +
          "hackathon sign-in codes, wallet email codes and GitHub sessions are refused " +
          "until it is. Set SESSION_SECRET (32+ random bytes) in the site's environment " +
          "variables for the production context and redeploy.",
      );
    }
    throw new MissingSessionSecretError();
  }
  if (!localKey) {
    localKey = randomBytes(32).toString("hex");
    console.warn(
      "[devstation] No SESSION_SECRET is set: using a per-process key, so grants and " +
        "codes do not survive a restart. Fine locally; a deployment refuses without it.",
    );
  }
  return localKey;
}
