import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { refundQuota, takeQuota } from "@/lib/records/usage.server";
import { recordPublished } from "@/lib/records/apps.server";
import { CLAIM_COOKIE, openClaims, ownerOf, readCookie } from "@/lib/agent-access/claims.server";

// Publishes a generated app to a public URL.
//
// Two paths, same handler:
//  - DevStation-hosted: uses this deployment's own Netlify token. Rate limited
//    per wallet and per IP, because it spends someone else's hosting quota and
//    puts arbitrary user content on a DevStation subdomain.
//  - Bring-your-own: the caller supplies their own token, so nothing of ours
//    is spent and the site lands in their account. Still rate limited per IP to
//    stop this being used as an open proxy to Netlify.
//
// Netlify's file-digest deploy API is a two-step handshake: POST the SHA1 of
// every file, get back the subset it does not already have, then PUT those.
// That is why this uploads only what is asked for rather than everything.

const FILES_LIMIT = 60;
const TOTAL_BYTES_LIMIT = 5 * 1024 * 1024;
const PER_WALLET_LIMIT = 5;
const PER_IP_LIMIT = 10;
const GLOBAL_LIMIT = 60;
const WINDOW_MS = 60 * 60 * 1000;

const bodySchema = z.object({
  /** path -> file contents. Paths are relative to the site root. */
  files: z.record(z.string(), z.string()),
  /** Wallet requesting the deploy, for per-wallet rate limiting. */
  requesterAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  /** Desired subdomain; sanitised and uniquified by Netlify anyway. */
  name: z.string().max(60).optional(),
  /** Deploy into the caller's OWN Netlify account instead of ours. */
  ownToken: z.string().min(10).optional(),
  /** Existing site to update, so republishing keeps the same URL. Only with
   *  ownToken: on the operator's token there is no record of who created a
   *  site, so a caller-chosen siteId let anyone overwrite any site that token
   *  can reach, other users' apps and potentially DevStation's own. */
  siteId: z
    .string()
    .regex(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      "not a Netlify site id",
    )
    .optional(),
});

function fail(reason: string, message: string, status: number) {
  return Response.json({ ok: false, reason, message }, { status });
}

/** The verified wallet behind this request, or null. See api.access.ts. */
function grantedOwner(request: Request): string | null {
  return ownerOf(openClaims(readCookie(request.headers.get("cookie"), CLAIM_COOKIE)));
}

const NO_GRANT = [
  "no_grant",
  "Connect a wallet and sign once to use this. It costs no gas.",
  401,
] as const;

// Server-only. Read inside the handler, never at module scope: some hosts bind
// env per request, where a module-level read is undefined.
function serverConfig() {
  const e = process.env;
  return {
    token: e.NETLIFY_AUTH_TOKEN ?? "",
    /** Optional Netlify team to create sites under. */
    accountSlug: e.NETLIFY_ACCOUNT_SLUG ?? "",
  };
}

async function sha1Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const NETLIFY = "https://api.netlify.com/api/v1";

async function netlify(path: string, token: string, init?: RequestInit) {
  return fetch(`${NETLIFY}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(60_000),
  });
}

export const Route = createFileRoute("/api/apps-deploy")({
  server: {
    handlers: {
      // Deliberately reports only whether hosting is available: never which
      // variables are set.
      GET: () => Response.json({ configured: serverConfig().token.length > 0 }),

      POST: async ({ request }) => {
        const raw = await request.json().catch(() => null);
        const parsed = bodySchema.safeParse(raw);
        if (!parsed.success) return fail("invalid_body", "Malformed deploy request.", 400);
        const { files, requesterAddress, name, ownToken, siteId } = parsed.data;

        // A deploy on the operator's Netlify token spends the operator's
        // account. Someone bringing their own token is spending their own, so
        // that path stays open to anyone: the grant exists to protect the
        // shared resource, not to gate the feature.
        const granted = grantedOwner(request);
        if (!ownToken && !granted) return fail(...NO_GRANT);
        if (siteId && !ownToken) {
          return fail(
            "site_not_allowed",
            "Updating an existing site needs your own Netlify token. DevStation-hosted deploys always create a new site.",
            400,
          );
        }
        if (granted && requesterAddress.toLowerCase() !== granted.toLowerCase()) {
          return fail("owner_mismatch", "You can only deploy under your own wallet.", 403);
        }

        const paths = Object.keys(files);
        if (paths.length === 0) return fail("invalid_body", "No files to deploy.", 400);
        if (paths.length > FILES_LIMIT) {
          return fail("too_large", `A site may have at most ${FILES_LIMIT} files.`, 400);
        }
        const totalBytes = Object.values(files).reduce((n, c) => n + c.length, 0);
        if (totalBytes > TOTAL_BYTES_LIMIT) {
          return fail("too_large", "That site is larger than 5MB.", 400);
        }
        // Each path becomes part of a Netlify API URL on the upload below, so a
        // ".." segment would walk out of /deploys/<id>/files/ to any API path,
        // with the operator's token. Plain relative file paths only.
        const badPath = paths.find(
          (p) =>
            p.length > 300 ||
            !/^[A-Za-z0-9._\-/ ]+$/.test(p) ||
            p.split("/").some((seg) => seg === "" || seg === "." || seg === ".."),
        );
        if (badPath !== undefined) {
          return fail("invalid_body", `Not a valid file path: ${badPath.slice(0, 80)}`, 400);
        }
        if (!paths.some((p) => p === "index.html" || p.endsWith("/index.html"))) {
          return fail("invalid_body", "A site needs an index.html.", 400);
        }

        const ip = clientKeyFromRequest(request);
        const wallet = requesterAddress.toLowerCase();
        if (
          !checkRateLimit(`appdeploy:ip:${ip}`, PER_IP_LIMIT, WINDOW_MS) ||
          (!ownToken &&
            (!checkRateLimit(`appdeploy:wallet:${wallet}`, PER_WALLET_LIMIT, WINDOW_MS) ||
              !checkRateLimit("appdeploy:global", GLOBAL_LIMIT, WINDOW_MS)))
        ) {
          return fail("rate_limited", "Too many deploys. Try again later.", 429);
        }

        const token = ownToken || serverConfig().token;
        if (!token) {
          return fail(
            "not_configured",
            "Hosting is not configured on this deployment. Add your own Netlify token to deploy to your account.",
            501,
          );
        }

        // DevStation's hosting: today's count, shared by every instance. Own
        // tokens spend their own account, so they are not counted.
        const who = { wallet, ip };
        if (!ownToken) {
          const quota = await takeQuota("publish", who);
          if (!quota.ok) return fail("rate_limited", quota.message, 429);
        }
        const providerFail = async (message: string) => {
          if (!ownToken) await refundQuota("publish", who);
          return fail("provider_error", message, 502);
        };

        try {
          // 1. Which files does Netlify still need?
          const digests: Record<string, string> = {};
          for (const [path, content] of Object.entries(files)) {
            digests[`/${path.replace(/^\/+/, "")}`] = await sha1Hex(content);
          }

          let site = siteId;
          if (!site) {
            const cfg = serverConfig();
            const createPath =
              !ownToken && cfg.accountSlug ? `/${cfg.accountSlug}/sites` : "/sites";
            const created = await netlify(createPath, token, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(name ? { name } : {}),
            });
            if (!created.ok) {
              const detail = await created.text();
              return providerFail(
                `Could not create the site (${created.status}). ${detail.slice(0, 200)}`,
              );
            }
            site = ((await created.json()) as { id: string }).id;
          }

          const deployResp = await netlify(`/sites/${site}/deploys`, token, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ files: digests }),
          });
          if (!deployResp.ok) {
            const detail = await deployResp.text();
            return providerFail(`Deploy rejected (${deployResp.status}). ${detail.slice(0, 200)}`);
          }
          const deploy = (await deployResp.json()) as {
            id: string;
            required?: string[];
            ssl_url?: string;
            deploy_ssl_url?: string;
          };

          // 2. Upload only the files it asked for, matched back by digest.
          const bySha = new Map<string, { path: string; content: string }>();
          for (const [path, content] of Object.entries(files)) {
            bySha.set(await sha1Hex(content), { path, content });
          }
          for (const sha of deploy.required ?? []) {
            const entry = bySha.get(sha);
            if (!entry) continue;
            const put = await netlify(
              `/deploys/${deploy.id}/files/${encodeURI(entry.path.replace(/^\/+/, ""))}`,
              token,
              {
                method: "PUT",
                headers: { "content-type": "application/octet-stream" },
                body: entry.content,
              },
            );
            if (!put.ok) {
              return providerFail(`Uploading ${entry.path} failed (${put.status}).`);
            }
          }

          const url = deploy.ssl_url ?? deploy.deploy_ssl_url ?? null;
          // DevStation's own record of it: the leaderboard and the showcase.
          if (granted && site) {
            await recordPublished({
              siteId: site,
              url,
              name: name ?? "App",
              owner: granted,
              hosted: ownToken ? "own" : "devstation",
            });
          }
          return Response.json({ ok: true, siteId: site, deployId: deploy.id, url });
        } catch (e) {
          return providerFail(
            e instanceof Error ? e.message : "The hosting provider was unreachable.",
          );
        }
      },
    },
  },
});
