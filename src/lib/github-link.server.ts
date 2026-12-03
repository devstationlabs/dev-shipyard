// The GitHub account the Coding Agent acts with, for pushing a project and
// importing a private repository.
//
// It is the one the person connected under Connected accounts (OAuth through
// /api/agent/oauth/github, stored encrypted per account in the database): the
// account's own grant, so it is theirs by construction. The console's own
// GitHub sign-in (github-oauth.server.ts, tied to a wallet) is not used here.

import { githubUser } from "./accounts.server";
import { connectorToken } from "./db/connectors.server";
import { requestOwner } from "./db/request.server";

export type LinkedGithub =
  | { ok: true; token: string; owner: string; login: string }
  | { ok: false; reason: string; message: string; status: number };

export async function linkedGithub(request: Request, action = "do that"): Promise<LinkedGithub> {
  const owner = requestOwner(request);
  if (!owner) {
    return {
      ok: false,
      reason: "no_grant",
      message: `Sign in to ${action}.`,
      status: 401,
    };
  }
  const token = await connectorToken(owner, "github").catch(() => null);
  if (!token) {
    return {
      ok: false,
      reason: "not_signed_in",
      message: "Connect GitHub in Connected accounts (your account menu) first.",
      status: 401,
    };
  }
  let who: Awaited<ReturnType<typeof githubUser>>;
  try {
    who = await githubUser(token);
  } catch {
    return {
      ok: false,
      reason: "github_unavailable",
      message: "GitHub is not answering right now. Try again in a minute.",
      status: 503,
    };
  }
  if (!who) {
    return {
      ok: false,
      reason: "not_signed_in",
      message: "Your GitHub connection has expired. Connect GitHub again in Connected accounts.",
      status: 401,
    };
  }
  return { ok: true, token, owner, login: who.login };
}
