import { createFileRoute } from "@tanstack/react-router";
import {
  markSandboxShared,
  sandboxHostEnabled,
  sandboxRunner,
  splitId,
  type RawInit,
  type RunnerReply,
  type TurnBody,
} from "@/lib/orchestrator/sandbox.server";
import { mediaRange, MEDIA_CHUNK } from "@/lib/coding-agent/media-range";
import { modelProblem } from "@/lib/db/access.server";
import { connectorEnvFor, listConnectors } from "@/lib/db/connectors.server";
import { mintTurnPass } from "@/lib/db/turn-token.server";
import { recordTurn } from "@/lib/db/turns.server";
import { bumpMetric, dbConfigured, select } from "@/lib/db/admin.server";
import { publishSite, siteUrl, SITES_DOMAIN } from "@/lib/hosting/sites.server";
import { recordAgentPublish } from "@/lib/coding-agent/showcase.server";
import { waitForReach } from "@/lib/hosting/reach.server";
import {
  addressRoom,
  heldInConsole,
  registerAgentHost,
} from "@/lib/coding-agent/site-hosts.server";
import { isMember, WAITLISTED } from "@/lib/access/members.server";
import { isControlPath, looksLikeSecret } from "@/lib/agent/workspace";
import { AUTO_MODEL, MODEL_IDS } from "@/lib/coding-agent/models";
import { accountAddress } from "@/lib/auth/account.server";
import { z } from "zod";
import {
  MAX_MEMORY_ENTRIES,
  MAX_MEMORY_ENTRY_CHARS,
  cleanMemory,
} from "@/lib/coding-agent/conversation-memory";
import { linkedGithub } from "@/lib/github-link.server";
import {
  branchNameFor,
  changedFiles,
  fetchTarball,
  getRepo,
  openPullRequest,
  parseRepo,
} from "@/lib/github-repos";
import { filesFromArchive, readTarGz } from "@/lib/repo-archive";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import {
  CLAIM_COOKIE,
  claimCookieHeader,
  holdsClaim,
  openClaims,
  ownerOf,
  emailOf,
  readCookie,
  withClaim,
} from "@/lib/coding-agent/claims.server";
import { runnerIsolation } from "@/lib/coding-agent/runner-health.server";

// The Coding Agent's one route.
//
// Starts a workspace on the runner, sends it messages, reads it back, builds
// its preview, and -- only when someone asks -- opens a pull request with their
// GitHub session. Starting and talking need a wallet, the same one signature
// the rest of the agent uses, because a run spends model credits and executes
// commands on DevStation's hardware. They do NOT need GitHub: a public
// repository is downloaded by the runner without a token, and a private one is
// read here with the person's session only if they have connected it.
//
// Everything a browser can touch is checked against the sealed claim cookie, so
// knowing a workspace id is not enough to read or drive somebody else's.

const START_LIMIT = 30;
const MESSAGE_LIMIT = 200;
const POLL_LIMIT = 4000;
const WINDOW_MS = 60 * 60 * 1000;
/** New projects (each a sandbox) one account may start in a day. */
const OWNER_DAILY_STARTS = 25;
const DAY_MS = 24 * WINDOW_MS;

/** What a private repository may bring in when read here, inside a serverless
 *  function's time and body limits. Public ones are fetched by the runner. */
const PRIVATE_IMPORT = { maxFiles: 3000, maxBytes: 8 * 1024 * 1024 };

/** Directories the workspace never reads back, so they are not reported as
 *  deleted when a pull request is compared against the repository. */
const UNREAD = /^(|.*\/)(\.git|\.agent|\.devstation|node_modules|\.next|dist|build|\.turbo)\//;

/** The deletions a pull request may propose. Paths the workspace never reads
 *  back are missing from it without anyone deleting them: skipped directories,
 *  and the tool configuration (.mcp.json, .git) and credential files the
 *  workspace refuses to hold. Proposing those as deletions would remove them
 *  from the user's repository. */
export function deletionsToPropose(deleted: string[]): string[] {
  return deleted.filter(
    (path) => !UNREAD.test(path) && !isControlPath(path) && !looksLikeSecret(path),
  );
}

function fail(reason: string, message: string, status: number) {
  return Response.json({ ok: false, reason, message }, { status });
}

const NO_GRANT = ["no_grant", "Sign in with your email to use the agent.", 401] as const;

function runnerConfig() {
  const e = process.env;
  return { url: (e.RUNNER_URL ?? "").replace(/\/+$/, ""), token: e.RUNNER_TOKEN ?? "" };
}

/**
 * Where a request goes: the project's own Vercel Sandbox, in this Vercel
 * account (src/lib/orchestrator). AGENT_HOST=runner sends everything to a
 * separate runner (RUNNER_URL, RUNNER_TOKEN) instead.
 *
 * A project started on the old runner has no sandbox: it is answered as gone,
 * and the browser, which keeps the project's files, recreates it in a
 * sandbox with the next message (the `restore` path below).
 */
async function runner(
  request: Request,
  path: string,
  init: RequestInit & RawInit & { owner?: string; turn?: TurnBody; claimed?: boolean } = {},
): Promise<RunnerReply> {
  if (!sandboxHostEnabled()) {
    // The separate runner is this site's own server, not a machine an agent
    // runs in, so its record of owners and builders is trusted: it passes
    // connected accounts on only to the owner's turns (services/runner).
    const { turn, claimed: _claimed, ...rest } = init;
    return httpRunner(
      request,
      path,
      turn ? { ...rest, body: await turn(init.owner ?? "", true) } : rest,
    );
  }
  const creating = path === "/agent/workspaces" && init.method === "POST";
  const id = decodeURIComponent(path.split("/")[3] ?? "");
  if (creating || splitId(id)) {
    return sandboxRunner(path, init, clientKeyFromRequest(request));
  }
  return { ok: false, status: 404, body: { ok: false, message: "That workspace is gone." } };
}

async function httpRunner(
  request: Request,
  path: string,
  init: RequestInit & RawInit & { owner?: string } = {},
): Promise<RunnerReply> {
  const { url, token } = runnerConfig();
  if (!url || !token) {
    return { ok: false, status: 503, body: { message: "The agent service is not configured." } };
  }
  try {
    const { raw, range, ...rest } = init;
    const res = await fetch(`${url}${path}`, {
      ...rest,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "x-devstation-caller": clientKeyFromRequest(request),
        ...(init.owner ? { "x-devstation-owner": init.owner } : {}),
        ...(range ? { range } : {}),
      },
    });
    if (raw && res.ok) return { ok: true, status: res.status, body: {}, response: res };
    const body = ((await res.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, body };
  } catch {
    return { ok: false, status: 502, body: { message: "The agent service could not be reached." } };
  }
}

/**
 * A file the agent shared in the chat, streamed from the project's machine.
 * A function's answer is capped at about 4.5 MB, so each answer carries at
 * most MEDIA_CHUNK bytes: a video or audio player asks for the next range by
 * itself, and a download is put together from ranges in the browser.
 */
async function mediaResponse(
  request: Request,
  id: string,
  owner: string,
  media: string,
): Promise<Response> {
  if (!/^media-[a-z0-9]{6,40}$/.test(media)) {
    return fail("not_found", "That file is no longer here.", 404);
  }
  const asked = request.headers.get("range");
  const range = mediaRange(asked);
  if (!range) return fail("bad_range", "That byte range cannot be served.", 416);
  const result = await runner(
    request,
    `/agent/workspaces/${encodeURIComponent(id)}/media/${media}`,
    { owner, raw: true, range },
  );
  const res = result.response;
  if (!res?.body) return Response.json(result.body, { status: result.status });
  const headers = new Headers({
    "content-type": res.headers.get("content-type") ?? "application/octet-stream",
    "accept-ranges": "bytes",
    // A shared file never changes under its id.
    "cache-control": "private, max-age=86400",
    "x-content-type-options": "nosniff",
    "x-media-name": res.headers.get("x-media-name") ?? "",
  });
  // Opened on its own (an SVG, say), a file runs nothing on this site. A PDF
  // is left to the browser's viewer, which a sandbox (or the site's own
  // object-src 'none') would turn off.
  headers.set(
    "content-security-policy",
    /^application\/pdf\b/.test(headers.get("content-type") ?? "")
      ? "frame-ancestors 'none'"
      : "sandbox; default-src 'none'; style-src 'unsafe-inline'",
  );
  const length = res.headers.get("content-length");
  if (length) headers.set("content-length", length);
  const contentRange = res.headers.get("content-range");
  const total = Number(contentRange?.split("/")[1]);
  // Asked for the whole file and it fit in one answer: say so plainly, so an
  // <img> or a plain link gets an ordinary 200.
  if (!asked && res.status === 206 && Number.isFinite(total) && total <= MEDIA_CHUNK) {
    return new Response(res.body, { status: 200, headers });
  }
  if (contentRange) headers.set("content-range", contentRange);
  return new Response(res.body, { status: res.status, headers });
}

const filesSchema = z.record(z.string().max(400), z.string());
const sourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("blank") }),
  z.object({
    kind: z.literal("files"),
    files: filesSchema,
    repo: z.string().max(200).optional(),
    ref: z.string().max(200).optional(),
  }),
  z.object({
    kind: z.literal("github"),
    repo: z.string().min(1).max(200),
    ref: z.string().max(200).optional(),
  }),
]);
type Source = z.infer<typeof sourceSchema>;
const memorySchema = z
  .array(
    z.object({
      role: z.enum(["user", "assistant"]),
      text: z.string().max(MAX_MEMORY_ENTRY_CHARS),
    }),
  )
  .max(MAX_MEMORY_ENTRIES);
type Memory = z.infer<typeof memorySchema>;

/** How the agent should take a message: which model (only those on offer)
 *  and whether to plan first. */
const turnOptions = {
  model: z
    .string()
    .refine((m) => m === AUTO_MODEL || MODEL_IDS.includes(m), "Unknown model.")
    .optional(),
  mode: z.enum(["build", "plan"]).optional(),
  /** Pictures for this message: JPEG or PNG data URLs, resized in the browser. */
  images: z
    .array(
      z
        .string()
        .max(1_500_000)
        .regex(/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/),
    )
    .max(4)
    .optional(),
};

const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    source: sourceSchema,
    /** The project's saved conversation, so a new machine remembers it. */
    memory: memorySchema.optional(),
    prompt: z.string().max(20_000).optional(),
    context: z.string().max(2000).optional(),
    ...turnOptions,
  }),
  z.object({
    action: z.literal("message"),
    id: z.string().min(1).max(80),
    prompt: z.string().min(1).max(20_000),
    context: z.string().max(2000).optional(),
    /** Sent with every message: if the runner has swept the workspace, it is
     *  recreated from this and the conversation carries on. */
    restore: sourceSchema.optional(),
    ...turnOptions,
  }),
  z.object({ action: z.literal("cancel"), id: z.string().min(1).max(80) }),
  z.object({
    action: z.literal("unqueue"),
    id: z.string().min(1).max(80),
    queueId: z.string().min(1).max(80),
  }),
  /** Open somebody else's workspace, as a builder they added. */
  z.object({ action: z.literal("join"), id: z.string().min(1).max(80) }),
  /** Add or remove a builder. Only the owner can; the runner checks. */
  z
    .object({
      action: z.literal("members"),
      id: z.string().min(1).max(80),
      /** A builder's account, by the email they sign in with... */
      email: z.string().trim().toLowerCase().email().max(320).optional(),
      /** ...or by the id the runner knows them by (removing one listed). */
      wallet: z
        .string()
        .regex(/^0x[a-fA-F0-9]{40}$/)
        .optional(),
      remove: z.boolean().optional(),
    })
    .refine((v) => !!v.email !== !!v.wallet, "Give an email or an id."),
  z.object({ action: z.literal("preview"), id: z.string().min(1).max(80) }),
  z.object({
    action: z.literal("publish_site"),
    id: z.string().min(1).max(80),
    slug: z.string().trim().toLowerCase().min(3).max(40),
    name: z.string().trim().max(120).default(""),
    /** List it on DevStation's showcase. Left out, a republish keeps the
     *  app's current choice. */
    showcase: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("pull_request"),
    id: z.string().min(1).max(80),
    repo: z.string().min(1).max(200),
    base: z.string().min(1).max(200),
    title: z.string().min(1).max(120),
    body: z.string().max(60_000).default(""),
  }),
]);

type Turn = { model?: string; mode?: "build" | "plan"; images?: string[] };

/**
 * What the runner takes for one turn: the model and plan flag, the pictures,
 * who sent it, the pass its sandbox uses to reach a model through this site
 * (no model key ever enters a sandbox: api/model), and, only when the sender
 * owns the project, their connected accounts.
 *
 * `payer` is the project's owner as this site recorded it. A builder's turn
 * is paid by the owner: the machine is the owner's, so a pass in the
 * builder's name would be one the owner's agent could take and spend.
 */
function turnBody(
  request: Request,
  sender: string,
  workspace: string,
  turn: Turn & { prompt?: string; context?: string },
): TurnBody {
  return async (payer, withAccounts) => {
    const model = turn.model && turn.model !== AUTO_MODEL ? turn.model : AUTO_MODEL;
    return JSON.stringify({
      prompt: turn.prompt,
      context: turn.context,
      ...(model !== AUTO_MODEL ? { model } : {}),
      ...(turn.mode === "plan" ? { plan: true } : {}),
      ...(turn.images?.length ? { images: turn.images } : {}),
      by: sender,
      proxy: {
        url: `${new URL(request.url).origin}/api/agent/model`,
        token: mintTurnPass({ owner: payer || sender, workspace, model }),
      },
      ...(withAccounts
        ? { env: await turnEnv(sender) }
        : // The agent is still told which accounts exist, and why it cannot
          // use them here, rather than concluding there are none.
          { withheld: await connectedNames(sender) }),
    });
  };
}

/**
 * Whether every model call this site ever metered for a workspace was this
 * account's (and there was at least one): evidence, written by this site and
 * never by the workspace's machine, that nobody else has worked there.
 */
async function onlyUserOf(workspace: string, owner: string): Promise<boolean> {
  if (!dbConfigured()) return false;
  try {
    const rows = await select<{ owner: string }>(
      "model_usage",
      `select=owner&workspace=eq.${encodeURIComponent(workspace)}&limit=500`,
    );
    return rows.length > 0 && rows.every((r) => r.owner.toLowerCase() === owner.toLowerCase());
  } catch {
    return false;
  }
}

function claimsOf(request: Request) {
  return openClaims(readCookie(request.headers.get("cookie"), CLAIM_COOKIE));
}

function withCookie(payload: unknown, cookie: string | null, status = 200): Response {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie) headers["set-cookie"] = cookie;
  return new Response(JSON.stringify(payload), { status, headers });
}

/** GitHub's answer for an anonymous look at a repository: 200 when public,
 *  404 when private or missing, anything else (rate limits) when unknown. */
async function publicRepoStatus(owner: string, name: string): Promise<number> {
  try {
    const res = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
      {
        headers: { accept: "application/vnd.github+json", "user-agent": "devstation" },
        signal: AbortSignal.timeout(8_000),
      },
    );
    return res.status;
  } catch {
    return 0;
  }
}

/** A private repository the person has connected is read here with their
 *  session. Anything else goes to the runner as it is. */
async function resolveSource(request: Request, source: Source): Promise<Source | Response> {
  if (source.kind !== "github") return source;
  const target = parseRepo(source.repo);
  if (!target)
    return fail("invalid_repo", "That is not a GitHub repository. Use owner/name or its URL.", 400);
  // A private repository is read with the person's session only when that
  // session is the GitHub account linked to the signed-in wallet. Otherwise it
  // goes to the runner as a public one.
  const linked = await linkedGithub(request, "import a private repository");
  if (!linked.ok) {
    // Fine for a public repository. For one that is not public, say why it
    // cannot be read, rather than letting the runner fail with "not found".
    if ((await publicRepoStatus(target.owner, target.name)) === 404) {
      return fail(
        linked.reason,
        `${linked.message} ${source.repo} is not public, so it can only be imported with the GitHub account linked to your wallet.`,
        linked.status,
      );
    }
    return source;
  }
  const { token } = linked;
  try {
    const repo = await getRepo(token, target.owner, target.name);
    if (!repo.private) return { kind: "github", repo: repo.fullName, ref: source.ref };
    const ref = source.ref || repo.defaultBranch;
    const read = filesFromArchive(
      readTarGz(await fetchTarball(token, repo.owner, repo.name, ref)),
      PRIVATE_IMPORT,
    );
    if ("error" in read) return fail("too_large", read.error, 413);
    return { kind: "files", files: read.files, repo: repo.fullName, ref };
  } catch {
    // Not visible to this account: let the runner try it as a public one and
    // report what it finds.
    return source;
  }
}

/** The person's connected accounts, for the agent to act as them this turn.
 *  Only what they connected in Connected accounts: disconnecting one there
 *  takes it away from the agent. */
/** The names of the accounts this person has connected ("GitHub", "Netlify"). */
async function connectedNames(owner: string): Promise<string[]> {
  try {
    return (await listConnectors(owner))
      .filter((c) => !c.needsReconnect)
      .map((c) => PROVIDER_NAMES[c.provider] ?? c.provider);
  } catch {
    return [];
  }
}

const PROVIDER_NAMES: Record<string, string> = {
  github: "GitHub",
  vercel: "Vercel",
  netlify: "Netlify",
  railway: "Railway",
  supabase: "Supabase",
};

async function turnEnv(owner: string): Promise<Record<string, string>> {
  return connectorEnvFor(owner).catch(() => ({}) as Record<string, string>);
}

async function create(
  request: Request,
  owner: string,
  source: Source,
  prompt: string | undefined,
  context: string | undefined,
  turn: Turn = {},
  memory?: Memory,
): Promise<{ ok: true; workspace: { id: string } & Record<string, unknown> } | Response> {
  const resolved = await resolveSource(request, source);
  if (resolved instanceof Response) return resolved;
  const made = await runner(request, "/agent/workspaces", {
    method: "POST",
    owner,
    body: JSON.stringify({ source: resolved, memory: cleanMemory(memory ?? []) }),
  });
  if (!made.ok) return fail("runner", String(made.body.message ?? "Could not start."), made.status);
  let workspace = made.body.workspace as { id: string } & Record<string, unknown>;
  if (prompt?.trim()) {
    const sent = await runner(
      request,
      `/agent/workspaces/${encodeURIComponent(workspace.id)}/messages`,
      {
        method: "POST",
        owner,
        turn: turnBody(request, owner, workspace.id, { ...turn, prompt, context }),
      },
    );
    if (!sent.ok)
      return fail("runner", String(sent.body.message ?? "Could not send."), sent.status);
    workspace = sent.body.workspace as typeof workspace;
    await bumpMetric("messages");
  }
  return { ok: true, workspace };
}

export const Route = createFileRoute("/api/agent/workspace")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const id = url.searchParams.get("id");
        if (!id) {
          const { url: runnerUrl, token } = runnerConfig();
          return Response.json({
            configured: sandboxHostEnabled() || Boolean(runnerUrl && token),
          });
        }
        // Who may read a workspace is decided by the runner, from the account
        // signed in here (the owner, or a builder they added), so a project
        // opens on any device and does not expire with a cookie.
        const owner = ownerOf(claimsOf(request));
        if (!owner) return fail(...NO_GRANT);
        if (
          !(await checkRateLimit(
            `workspace:poll:${clientKeyFromRequest(request)}`,
            POLL_LIMIT,
            WINDOW_MS,
          ))
        ) {
          return fail("rate_limited", "Too many requests. Wait a moment.", 429);
        }
        const media = url.searchParams.get("media");
        if (media) return mediaResponse(request, id, owner, media);
        const members = url.searchParams.get("members");
        const shot = url.searchParams.get("shot");
        const suffix = shot
          ? /^shot-[a-z0-9]+-\d+$/.test(shot)
            ? `/shot/${shot}`
            : "/shot/invalid"
          : url.searchParams.get("files")
            ? "/files"
            : url.searchParams.get("preview")
              ? "/preview"
              : members
                ? "/members"
                : "";
        const result = await runner(
          request,
          `/agent/workspaces/${encodeURIComponent(id)}${suffix}`,
          {
            owner,
          },
        );
        // The sandbox reports each finished turn itself; this catches one
        // whose report was lost. Credited to its sender, not to the poller.
        if (!suffix && result.ok) {
          await recordTurn(owner, id, result.body.workspace);
        }
        return Response.json(result.body, { status: result.status });
      },

      POST: async ({ request }) => {
        const parsed = bodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail("invalid_body", "Malformed request.", 400);
        const data = parsed.data;
        const claims = claimsOf(request);
        const key = clientKeyFromRequest(request);
        // An account whose access an admin took away keeps its cookie until
        // it next signs in: it builds nothing meanwhile.
        const signedIn = ownerOf(claims);
        if (signedIn && !(await isMember(signedIn))) {
          return Response.json({ ok: false, ...WAITLISTED }, { status: 403 });
        }

        if (data.action === "create") {
          const owner = ownerOf(claims);
          if (!owner) return fail(...NO_GRANT);
          if (
            !(await checkRateLimit(`workspace:start:${key}`, START_LIMIT, WINDOW_MS)) ||
            !(await checkRateLimit(`workspace:start-owner:${owner}`, OWNER_DAILY_STARTS, DAY_MS))
          ) {
            return fail("rate_limited", "Too many workspaces started. Try again later.", 429);
          }
          const { url, token } = runnerConfig();
          // A sandbox is its own isolation; a separate runner proves it has some.
          if (!sandboxHostEnabled() && url && token) {
            const isolation = await runnerIsolation(url, token);
            if (!isolation.ok) return fail("not_isolated", isolation.why, 503);
          }
          if (data.prompt?.trim()) {
            const locked = await modelProblem(owner, data.model);
            if (locked) {
              return fail(
                locked.status === 402 ? "upgrade_required" : "plans_unavailable",
                locked.message,
                locked.status,
              );
            }
          }
          const made = await create(
            request,
            owner,
            data.source,
            data.prompt,
            data.context,
            data,
            data.memory,
          );
          if (made instanceof Response) return made;
          await bumpMetric("projects_created");
          return withCookie(made, claimCookieHeader(withClaim(claims, made.workspace.id, owner)));
        }

        if (data.action === "message") {
          const owner = ownerOf(claims);
          if (!owner) return fail(...NO_GRANT);
          if (!(await checkRateLimit(`workspace:message:${key}`, MESSAGE_LIMIT, WINDOW_MS))) {
            return fail("rate_limited", "Too many messages. Try again later.", 429);
          }
          const locked = await modelProblem(owner, data.model);
          if (locked) {
            return fail(
              locked.status === 402 ? "upgrade_required" : "plans_unavailable",
              locked.message,
              locked.status,
            );
          }
          const sent = await runner(
            request,
            `/agent/workspaces/${encodeURIComponent(data.id)}/messages`,
            {
              method: "POST",
              owner,
              turn: turnBody(request, owner, data.id, data),
              claimed: holdsClaim(claimsOf(request), data.id) || (await onlyUserOf(data.id, owner)),
            },
          );
          if (sent.ok) {
            await bumpMetric("messages");
            return Response.json(sent.body);
          }
          if (sent.status === 404 && data.restore) {
            // A new machine, the same as "create": held to the same limits, or
            // a message to a made-up id would start machines without any.
            if (
              !(await checkRateLimit(`workspace:start:${key}`, START_LIMIT, WINDOW_MS)) ||
              !(await checkRateLimit(`workspace:start-owner:${owner}`, OWNER_DAILY_STARTS, DAY_MS))
            ) {
              return fail("rate_limited", "Too many workspaces started. Try again later.", 429);
            }
            const made = await create(
              request,
              owner,
              data.restore,
              data.prompt,
              data.context,
              data,
            );
            if (made instanceof Response) return made;
            return withCookie(
              { ...made, replaced: true },
              claimCookieHeader(withClaim(claims, made.workspace.id, owner)),
            );
          }
          return fail("runner", String(sent.body.message ?? "Could not send."), sent.status);
        }

        if (data.action === "join") {
          const owner = ownerOf(claims);
          if (!owner) return fail(...NO_GRANT);
          if (!(await checkRateLimit(`workspace:join:${key}`, START_LIMIT, WINDOW_MS))) {
            return fail("rate_limited", "Too many workspaces opened. Try again later.", 429);
          }
          const path = `/agent/workspaces/${encodeURIComponent(data.id)}`;
          const members = await runner(request, `${path}/members`, { owner });
          if (!members.ok) {
            return fail(
              "runner",
              String(members.body.message ?? "That workspace is gone."),
              members.status,
            );
          }
          if (!members.body.role) {
            return fail(
              "not_invited",
              "This account has not been added to that app. Ask its owner to add it by your email.",
              403,
            );
          }
          // A builder opening the project: its machine is shared from now on,
          // and never again receives the owner's connected accounts.
          if (members.body.role !== "owner" && sandboxHostEnabled()) {
            await markSandboxShared(data.id);
          }
          const [view, files] = await Promise.all([
            runner(request, path, { owner }),
            runner(request, `${path}/files`, { owner }),
          ]);
          if (!view.ok) {
            return fail(
              "runner",
              String(view.body.message ?? "That workspace is gone."),
              view.status,
            );
          }
          return withCookie(
            {
              ok: true,
              role: members.body.role,
              workspace: view.body.workspace,
              files: files.body.files ?? {},
            },
            claimCookieHeader(withClaim(claims, data.id, owner)),
          );
        }

        // Everything below acts on one workspace; the runner checks that the
        // signed-in account is its owner or a builder.
        const owner = ownerOf(claims);
        if (!owner) return fail(...NO_GRANT);

        if (data.action === "members") {
          const result = await runner(
            request,
            `/agent/workspaces/${encodeURIComponent(data.id)}/members`,
            {
              method: "POST",
              owner,
              // A builder added by email is known to the runner by the account
              // id that email signs in as (lib/auth/account.server.ts).
              body: JSON.stringify({
                wallet: data.email ? accountAddress(data.email) : data.wallet,
                remove: data.remove === true,
              }),
            },
          );
          // A builder added: the machine counts as shared from now on (see
          // sandboxShared), whatever happens to the builder later.
          if (result.ok && data.remove !== true && sandboxHostEnabled()) {
            await markSandboxShared(data.id);
          }
          return Response.json(result.body, { status: result.status });
        }

        if (data.action === "publish_site") {
          // Publishing: the project's built files, all of them, from its
          // machine, up as a new deploy of <slug>.devstation.online.
          if (!(await checkRateLimit(`publish:${owner}`, 30, 60 * 60_000))) {
            return fail("rate_limited", "Too many publishes in an hour. Wait a little.", 429);
          }
          if (!dbConfigured()) return fail("not_configured", "Hosting is not set up yet.", 503);
          const built = await runner(
            request,
            `/agent/workspaces/${encodeURIComponent(data.id)}/preview?all=1`,
            { method: "GET", owner },
          );
          if (!built.ok) {
            return fail(
              "no_build",
              built.status === 404
                ? "There is no build to publish yet. Build the preview first (the hammer above the preview), then publish."
                : String(built.body.message ?? "The build could not be read."),
              built.status === 404 ? 409 : built.status,
            );
          }
          // One owner per name across both stores, and room for its address.
          if (await heldInConsole(data.slug, owner)) {
            return fail(
              "taken",
              `${data.slug}.${SITES_DOMAIN} is taken. Choose another name.`,
              409,
            );
          }
          const room = await addressRoom(data.slug);
          if (!room.ok) return fail("full", room.message, 503);
          const published = await publishSite({
            owner,
            slug: data.slug,
            name: data.name,
            workspace: data.id,
            dist: (built.body.dist as Record<string, string>) ?? {},
            assets: (built.body.assets as Record<string, string>) ?? {},
          }).catch((error: unknown) => {
            // An upload that failed, or another publish taking the same
            // name a moment earlier: say so plainly.
            console.error("publish", error);
            const taken = /duplicate|unique|23505/i.test(String(error));
            return {
              ok: false as const,
              message: taken
                ? `${data.slug}.${SITES_DOMAIN} was just taken. Choose another name.`
                : "The app could not be uploaded just now. Try publishing again in a moment.",
            };
          });
          if (!published.ok) return fail("publish", published.message, 400);
          await bumpMetric("sites_published");
          // On Netlify an app's address opens only once the site lists it.
          const address = await registerAgentHost(published.site.slug);
          if (!address.ok) console.error("agent publish: address not registered:", address.message);
          // On DevStation's showcase and in the builder's apps, under the
          // wallet or account the same email has (lib/coding-agent/showcase.server.ts).
          await recordAgentPublish({
            slug: published.site.slug,
            name: published.site.name || data.name || published.site.slug,
            account: owner,
            email: emailOf(claimsOf(request)),
            showcase: data.showcase,
          });
          // Uploaded is not the same as reachable: open the address the way a
          // visitor would and say whether it shows this deploy.
          const reach = await waitForReach(`${published.site.slug}.${SITES_DOMAIN}`, {
            slug: published.site.slug,
            deploy: published.site.current_deploy,
          }).catch(() => null);
          return Response.json({
            ok: true,
            site: published.site,
            url: siteUrl(published.site.slug),
            reach,
          });
        }

        if (data.action === "unqueue") {
          const result = await runner(
            request,
            `/agent/workspaces/${encodeURIComponent(data.id)}/unqueue`,
            { method: "POST", owner, body: JSON.stringify({ queueId: data.queueId }) },
          );
          return Response.json(result.body, { status: result.status });
        }

        if (data.action === "cancel" || data.action === "preview") {
          const result = await runner(
            request,
            `/agent/workspaces/${encodeURIComponent(data.id)}/${data.action}`,
            { method: "POST", owner },
          );
          return Response.json(result.body, { status: result.status });
        }

        // Opening a pull request is the one thing here that needs GitHub, and
        // it is the person's own action, with their own session.
        const linked = await linkedGithub(request, "open a pull request");
        if (!linked.ok) return fail(linked.reason, linked.message, linked.status);
        const { token } = linked;
        const target = parseRepo(data.repo);
        if (!target) return fail("invalid_repo", "That is not a repository.", 400);

        const current = await runner(
          request,
          `/agent/workspaces/${encodeURIComponent(data.id)}/files`,
          { owner },
        );
        if (!current.ok)
          return fail("runner", String(current.body.message ?? "No files."), current.status);
        const files = current.body.files as Record<string, string>;

        try {
          const base = filesFromArchive(
            readTarGz(await fetchTarball(token, target.owner, target.name, data.base)),
          );
          if ("error" in base) return fail("too_large", base.error, 413);
          const change = changedFiles(base.files, files);
          const deleted = deletionsToPropose(change.deleted);
          if (Object.keys(change.files).length === 0 && deleted.length === 0) {
            return fail(
              "empty",
              "Nothing differs from the repository, so there is nothing to propose.",
              400,
            );
          }
          const pull = await openPullRequest(
            token,
            target.owner,
            target.name,
            {
              files: change.files,
              deleted,
              message: `${data.title}\n\nOpened from DevStation.`,
              branch: branchNameFor(data.title),
              base: data.base,
            },
            { title: data.title, body: data.body },
          );
          return Response.json({ ok: true, pull });
        } catch (e) {
          return fail("github", e instanceof Error ? e.message : "The pull request failed.", 400);
        }
      },
    },
  },
});
