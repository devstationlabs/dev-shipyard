import { createFileRoute } from "@tanstack/react-router";
import {
  STATE_COOKIE_NAME,
  sessionCookie,
  RETURN_COOKIE_NAME,
  callbackUrl,
  clearedCookie,
  githubConfig,
  readCookie,
  safeReturnPath,
  sealSession,
  stateValid,
} from "@/lib/github-oauth.server";
import { githubUser, grantedOwner, linkGithub } from "@/lib/accounts.server";
import { GithubTimeoutError, githubFetch, readGithub } from "@/lib/github-fetch";

// Where GitHub sends the user back. Exchanges the code for a token, stores it
// in an httpOnly cookie, and returns to the page they started from.

export const Route = createFileRoute("/api/github/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const secure = url.protocol === "https:";
        const returnTo =
          safeReturnPath(readCookie(request.headers.get("cookie"), RETURN_COOKIE_NAME)) ??
          "/launchkit/apps";
        const withParam = (msg: string) =>
          `${returnTo}${returnTo.includes("?") ? "&" : "?"}github=${encodeURIComponent(msg)}`;
        const back = (msg?: string) =>
          new Response(null, {
            status: 302,
            headers: [
              ["location", msg ? withParam(msg) : returnTo],
              ["set-cookie", clearedCookie(STATE_COOKIE_NAME, secure)],
              ["set-cookie", clearedCookie(RETURN_COOKIE_NAME, secure)],
            ],
          });

        const cfg = githubConfig();
        if (!cfg.configured) return back("not_configured");

        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        const cookieState = readCookie(request.headers.get("cookie"), STATE_COOKIE_NAME);

        // The state must be one WE issued and must match the cookie. Without
        // both checks an attacker could complete a login of their choosing in
        // the victim's browser and have their own repositories pushed to.
        if (!code || !state || state !== cookieState || !stateValid(state)) {
          return back("bad_state");
        }

        let timedOut = false;
        const res = await githubFetch("https://github.com/login/oauth/access_token", {
          method: "POST",
          headers: { accept: "application/json", "content-type": "application/json" },
          body: JSON.stringify({
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
            code,
            redirect_uri: callbackUrl(request),
          }),
        }).catch((e) => {
          timedOut = e instanceof GithubTimeoutError;
          if (!timedOut) console.error("[devstation] GitHub token exchange failed:", e);
          return null;
        });
        if (timedOut) return back("github_timeout");
        if (!res || !res.ok) return back("exchange_failed");

        const body = (await readGithub(() => res.json()).catch(() => null)) as {
          access_token?: string;
          error?: string;
        } | null;
        if (!body?.access_token) return back(body?.error || "no_token");

        // A GitHub account belongs to one wallet, and a wallet to one GitHub
        // account. This redirect is the one place where both are known: the
        // claim cookie rides back from GitHub with it.
        const owner = await grantedOwner(request);
        if (!owner) return back("connect_wallet");
        const user = await githubUser(body.access_token).catch((e) =>
          e instanceof GithubTimeoutError ? ("timeout" as const) : ("down" as const),
        );
        if (user === "timeout") return back("github_timeout");
        if (user === "down") return back("github_unreachable");
        if (!user) return back("no_account");
        const linked = await linkGithub(owner, { id: user.id, login: user.login });
        if (!linked.ok) return back(linked.error);

        return new Response(null, {
          status: 302,
          headers: [
            ["location", withParam("connected")],
            ["set-cookie", sessionCookie(sealSession(body.access_token), secure)],
            ["set-cookie", clearedCookie(STATE_COOKIE_NAME, secure)],
            ["set-cookie", clearedCookie(RETURN_COOKIE_NAME, secure)],
          ],
        });
      },
    },
  },
});
