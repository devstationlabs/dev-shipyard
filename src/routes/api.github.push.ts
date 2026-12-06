import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { COOKIE_NAME, openSession, readCookie } from "@/lib/github-oauth.server";
import { createRepo, findRepo, pushFiles, repoNameFrom } from "@/lib/github";
import { githubMessage } from "@/lib/github-errors";
import { accountOf, githubUser, grantedOwner } from "@/lib/accounts.server";

// Creates a repository for an app, then pushes the app to it, using the
// signed-in session. Two steps the page shows separately:
//   action "create": the repository (an existing one of that name is reused);
//   action "push":   the files, as one commit on its default branch.
// Without an action it does both.
//
// This runs on the server because the OAuth token lives in an httpOnly cookie
// and is deliberately unreadable from the page. The browser sends the files and
// the repo name; it never sees, and never needs, the token.

const FILES_LIMIT = 300;
/** Netlify refuses a request body over 6 MB before it reaches the function,
 *  so the files (plus the JSON around them) have to fit under that. */
const TOTAL_BYTES_LIMIT = 5 * 1024 * 1024;
const BODY_BYTES_LIMIT = 6 * 1024 * 1024;

const body = z.object({
  repoName: z.string().min(1).max(120),
  isPrivate: z.boolean().default(true),
  files: z.record(z.string(), z.string()).default({}),
  message: z.string().max(200).optional(),
  action: z.enum(["create", "push", "both"]).default("both"),
});

function fail(reason: string, message: string, status: number) {
  return Response.json({ ok: false, reason, message }, { status });
}

export const Route = createFileRoute("/api/github/push")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const token = openSession(readCookie(request.headers.get("cookie"), COOKIE_NAME));
        if (!token) return fail("not_signed_in", "Connect your GitHub account first.", 401);

        // The cookie says which GitHub account; the grant says which wallet.
        // A push needs them to be the pair that was linked, or the link would
        // be decoration and any session in the browser could push.
        const owner = await grantedOwner(request);
        if (!owner) {
          return fail("no_grant", "Connect a wallet and sign once to push. It costs no gas.", 401);
        }
        let user: Awaited<ReturnType<typeof githubUser>>;
        try {
          user = await githubUser(token);
        } catch (e) {
          return fail(
            "unreachable",
            e instanceof Error ? e.message : "GitHub could not be reached.",
            502,
          );
        }
        if (!user) return fail("not_signed_in", "Connect your GitHub account first.", 401);
        const account = await accountOf(owner);
        if (!account) {
          return fail("unreachable", "Your account could not be read right now.", 502);
        }
        if (account.github?.id !== user.id) {
          return fail(
            "not_linked",
            account.github
              ? `This wallet is linked to @${account.github.login}, not @${user.login}.`
              : `Link @${user.login} to this wallet before pushing.`,
            403,
          );
        }

        if (Number(request.headers.get("content-length") ?? 0) > BODY_BYTES_LIMIT) {
          return fail("too_large", "That app is too large to push (at most 5 MB of files).", 413);
        }
        const parsed = body.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail("invalid_body", "Malformed push request.", 400);

        const { action } = parsed.data;
        const repoName = repoNameFrom(parsed.data.repoName);

        if (action === "create") {
          try {
            const repo = await createRepo({ token, repoName, isPrivate: parsed.data.isPrivate });
            return Response.json({ ok: true, repo: { ...repo, pushedAt: 0 } });
          } catch (e) {
            return fail(
              "github",
              githubMessage(e, "GitHub could not create the repository. Try again in a minute."),
              400,
            );
          }
        }

        const paths = Object.keys(parsed.data.files);
        if (paths.length === 0) return fail("empty", "There is nothing to push yet.", 400);
        if (paths.length > FILES_LIMIT) {
          return fail("too_many", `Too many files (limit ${FILES_LIMIT}).`, 413);
        }
        const bytes = Object.values(parsed.data.files).reduce(
          (n, c) => n + Buffer.byteLength(c),
          0,
        );
        if (bytes > TOTAL_BYTES_LIMIT) {
          return fail("too_large", "That app is too large to push (at most 5 MB of files).", 413);
        }

        try {
          const repo =
            action === "push"
              ? await findRepo(token, user.login, repoName)
              : await createRepo({ token, repoName, isPrivate: parsed.data.isPrivate });
          if (!repo) {
            return fail(
              "no_repo",
              `There is no repository ${repoName} on your GitHub account. Create it first.`,
              404,
            );
          }
          const target = await pushFiles({
            token,
            repo,
            files: parsed.data.files,
            message: parsed.data.message,
          });
          return Response.json({ ok: true, repo: target });
        } catch (e) {
          // GitHub's own short message is the useful one ("name already
          // exists on this account") and passes through; anything that looks
          // like a network or runtime error is logged and replaced
          // (github-errors.ts), since it can describe the server.
          return fail(
            "github",
            githubMessage(e, "The push to GitHub failed. Try again in a minute."),
            400,
          );
        }
      },
    },
  },
});
