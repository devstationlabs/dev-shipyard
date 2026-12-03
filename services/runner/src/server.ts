// The agent server's HTTP API: the Coding Agent's workspaces (one per project,
// in its own Vercel Sandbox, or on a separate runner), plus the shared rate
// limits and account links the site keeps here. Everything assumes the code
// it runs is hostile.

import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { byteRange, type SharedMedia } from "../../../src/lib/agent/media";
import { readinessProblem, sandboxReadiness } from "../../../src/lib/agent/sandbox-exec";
import { sandboxEnabled } from "./sandbox-mode";
import { RateStore, parseHit } from "./rate-store";
import { tokenMatches, withinRateLimit } from "./gate";
import { AccountsStore, accountsFile } from "./accounts";
import { codeMessage, mailConfigured, sendMail } from "./mail";
import {
  cleanImages,
  connectorEnv,
  cancelWorkspace,
  createWorkspace,
  getWorkspace,
  initWorkspaceStore,
  parseWorkspaceSource,
  previewAssets,
  workspaceShot,
  workspaceMedia,
  previewDist,
  sendWorkspaceMessage,
  setCollaborator,
  startWorkspacePreview,
  workspaceFiles,
  workspaceMembers,
  unqueueMessage,
  MAX_ASSETS_PUBLISH,
  providersOf,
  workspaceRole,
  workspaceView,
} from "./workspace-agent";

const PORT = Number(process.env.PORT ?? 8792);
/** What each account is linked to: one GitHub account, one email. See accounts.ts. */
const accounts = new AccountsStore(accountsFile());
const HOST = process.env.RUNNER_HOST ?? "127.0.0.1";
const TOKEN = process.env.RUNNER_TOKEN ?? "";
const rateStore = new RateStore();
/** RUNNER_TOKEN is full trust: whoever holds it can name any account as the
 *  owner of a request (see ARCHITECTURE.md). A short one is guessable, so the
 *  runner will not start with it. Unset leaves every authenticated route
 *  closed (gate.ts); the accounts store then needs SESSION_SECRET to start. */
const MIN_TOKEN_LENGTH = 32;
if (TOKEN && TOKEN.length < MIN_TOKEN_LENGTH) {
  console.error(
    `[runner] RUNNER_TOKEN is ${TOKEN.length} characters; it must be at least ${MIN_TOKEN_LENGTH}. ` +
      "Generate one with: openssl rand -hex 32",
  );
  process.exit(1);
}

/** Read a JSON body with a ceiling, the same way every other route here does.
 *  Factored out when a fourth copy of it was about to be written. */
async function readJsonBody<T>(
  req: import("node:http").IncomingMessage,
  limit: number,
): Promise<{ ok: true; value: T } | { ok: false; status: number; message: string }> {
  let raw = "";
  let tooBig = false;
  req.on("data", (chunk) => {
    raw += chunk;
    if (raw.length > limit) {
      tooBig = true;
      req.destroy();
    }
  });
  await new Promise((r) => req.on("end", r).on("close", r));
  if (tooBig) return { ok: false, status: 413, message: "Request too large" };
  try {
    return { ok: true, value: JSON.parse(raw) as T };
  } catch {
    return { ok: false, status: 400, message: "Malformed JSON" };
  }
}

function json(res: import("node:http").ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

/** A shared file, whole or the byte range asked for. */
function sendMedia(
  req: import("node:http").IncomingMessage,
  res: import("node:http").ServerResponse,
  file: string,
  media: SharedMedia,
) {
  const size = media.size;
  const range = byteRange(String(req.headers.range ?? ""), size);
  const headers: Record<string, string | number> = {
    "content-type": media.type,
    "accept-ranges": "bytes",
    "x-media-name": encodeURIComponent(media.name),
  };
  if (range === "unsatisfiable") {
    res.writeHead(416, { ...headers, "content-range": `bytes */${size}` });
    return res.end();
  }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  res.writeHead(range ? 206 : 200, {
    ...headers,
    "content-length": end - start + 1,
    ...(range ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
  });
  const stream = createReadStream(file, { start, end });
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

/** Per-client key for login rate limiting. Behind Caddy the socket address is
 *  always the proxy, so the forwarded header is what distinguishes callers;
 *  only the first hop is used, the rest is caller-controlled. */
function clientKey(req: import("node:http").IncomingMessage): string {
  const fwd = req.headers["x-forwarded-for"];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(",")[0]?.trim();
  return first || req.socket.remoteAddress || "unknown";
}

async function route(
  req: import("node:http").IncomingMessage,
  res: import("node:http").ServerResponse,
) {
  // No CORS headers at all, deliberately. Only DevStation's server calls this,
  // server-to-server, where CORS does not apply. Advertising "*" on an endpoint
  // that runs code invites a browser to try, and the answer is always no.
  if (req.method === "OPTIONS") return void res.writeHead(405).end();

  if (req.url === "/health") {
    return json(res, 200, {
      ok: true,
      // Which agent server this is (set by the site that started it).
      build: process.env.DEVSTATION_BUILD ?? "",
      // The agent's own isolation: a separate runner refuses a job it cannot
      // contain, and the site checks this before sending it one.
      agentSandbox: await (async () => {
        const enabled = sandboxEnabled();
        if (!enabled) return { enabled: false, ready: false, why: "DEVSTATION_SANDBOX=off" };
        const readiness = await sandboxReadiness();
        const problem = readinessProblem(readiness);
        return {
          enabled: true,
          ready: problem === null,
          image: readiness.imageName,
          runtime: readiness.runtimeName,
          ...(problem ? { why: problem } : {}),
        };
      })(),
    });
  }

  const path = (req.url ?? "/").split("?")[0];

  // Shared rate limits for the app's serverless functions (see rate-store.ts).
  if (path === "/limits/hit") {
    if (!tokenMatches(req.headers.authorization, TOKEN)) {
      return json(res, 401, { ok: false, message: "Unauthorized" });
    }
    if (req.method !== "POST") return json(res, 405, { ok: false, message: "Method not allowed" });
    const body = await readJsonBody<unknown>(req, 2_000);
    if (!body.ok) return json(res, body.status, { ok: false, message: body.message });
    const hit = parseHit(body.value);
    if ("error" in hit) return json(res, 400, { ok: false, message: `Invalid ${hit.error}` });
    return json(res, 200, { ok: true, allowed: rateStore.hit(hit.key, hit.limit, hit.windowMs) });
  }

  // What an account is linked to: one GitHub account, one verified email.
  //
  // The wallet is the owner header, set by DevStation's server from the signed
  // claim; a browser cannot name a wallet here. See accounts.ts for why the
  // link is one-to-one in both directions.
  if (path === "/account" || path.startsWith("/account/")) {
    if (!tokenMatches(req.headers.authorization, TOKEN)) {
      return json(res, 401, { ok: false, message: "Unauthorized" });
    }
    const owner = String(req.headers["x-devstation-owner"] ?? "").slice(0, 100);
    if (!/^0x[a-fA-F0-9]{40}$/.test(owner)) {
      return json(res, 400, { ok: false, message: "A wallet address is required." });
    }
    const caller = String(req.headers["x-devstation-caller"] ?? "").slice(0, 100) || clientKey(req);
    if (!withinRateLimit(`account:${caller}`, 120)) {
      return json(res, 429, { ok: false, message: "Too many requests from this client." });
    }
    const rest = path.slice("/account".length).replace(/^\//, "");

    if (!rest && req.method === "GET") {
      return json(res, 200, {
        ok: true,
        account: accounts.view(owner),
        mailConfigured: mailConfigured(),
      });
    }

    if (rest === "github" && req.method === "POST") {
      const body = await readJsonBody<{ id?: unknown; login?: unknown }>(req, 2_000);
      if (!body.ok) return json(res, body.status, { ok: false, message: body.message });
      const linked = accounts.linkGithub(owner, {
        id: Number(body.value.id),
        login: String(body.value.login ?? "").slice(0, 100),
      });
      if (!linked.ok) {
        return json(res, linked.error === "bad_request" ? 400 : 409, {
          ok: false,
          error: linked.error,
          message: linked.message,
        });
      }
      return json(res, 200, { ok: true, account: linked.view });
    }

    if (rest === "github" && req.method === "DELETE") {
      return json(res, 200, { ok: true, account: accounts.unlinkGithub(owner) });
    }

    if (rest === "email/start" && req.method === "POST") {
      const body = await readJsonBody<{ email?: unknown }>(req, 2_000);
      if (!body.ok) return json(res, body.status, { ok: false, message: body.message });
      const started = accounts.startEmail(owner, String(body.value.email ?? ""));
      if (!started.ok) {
        return json(
          res,
          started.error === "cooldown" || started.error === "rate_limited" ? 429 : 400,
          {
            ok: false,
            error: started.error,
            message: started.message,
            retryIn: started.retryIn,
          },
        );
      }
      const { subject, text, html } = codeMessage(started.code);
      const sent = await sendMail({ to: started.address, subject, text, html });
      if (!sent.ok) {
        // Nothing arrived, so nothing is pending: the person can try again at
        // once rather than waiting out a cooldown for a code they never got.
        accounts.cancelEmail(owner);
        return json(res, sent.reason === "not_configured" ? 503 : 502, {
          ok: false,
          error: sent.reason,
          message: sent.message,
        });
      }
      return json(res, 200, { ok: true, account: accounts.view(owner) });
    }

    if (rest === "email/verify" && req.method === "POST") {
      const body = await readJsonBody<{ code?: unknown }>(req, 2_000);
      if (!body.ok) return json(res, body.status, { ok: false, message: body.message });
      const done = accounts.verifyEmail(owner, String(body.value.code ?? ""));
      if (!done.ok) {
        return json(res, 400, {
          ok: false,
          error: done.error,
          message: done.message,
          left: done.left,
        });
      }
      return json(res, 200, { ok: true, account: done.view });
    }

    if (rest === "email" && req.method === "DELETE") {
      return json(res, 200, { ok: true, account: accounts.unlinkEmail(owner) });
    }

    return json(res, 404, { ok: false, message: "Not found" });
  }

  // The Coding Agent in the browser: a conversation over a workspace that
  // persists between messages. See workspace-agent.ts.
  if (path.startsWith("/agent/workspaces")) {
    if (!tokenMatches(req.headers.authorization, TOKEN)) {
      return json(res, 401, { ok: false, message: "Unauthorized" });
    }
    const [id, action] = path.slice("/agent/workspaces".length).replace(/^\//, "").split("/");
    const caller = String(req.headers["x-devstation-caller"] ?? "").slice(0, 100) || clientKey(req);

    if (!id && req.method === "POST") {
      if (!withinRateLimit(`workspace:${caller}`)) {
        return json(res, 429, { ok: false, message: "Too many workspaces from this client." });
      }
      const body = await readJsonBody<{ source?: unknown }>(req, 14_000_000);
      if (!body.ok) return json(res, body.status, { ok: false, message: body.message });
      const parsed = parseWorkspaceSource(body.value.source);
      if ("error" in parsed) return json(res, 400, { ok: false, message: parsed.error });
      const created = await createWorkspace({
        owner: String(req.headers["x-devstation-owner"] ?? "").slice(0, 100),
        source: parsed.source,
        files: parsed.files,
      });
      if (!created.ok) return json(res, 400, { ok: false, message: created.message });
      return json(res, 200, { ok: true, workspace: workspaceView(created.session) });
    }

    // Every workspace route answers only its owner or a builder they added,
    // named by the site in the owner header from the signed-in account (never
    // by the browser). Joining asks "members" first, which says the role
    // without needing one. A missing workspace answers 404 below, which tells
    // the site to recreate it.
    const sender = String(req.headers["x-devstation-owner"] ?? "").slice(0, 100);
    const role = id && getWorkspace(id) ? workspaceRole(id, sender) : null;
    if (id && getWorkspace(id) && !role && action !== "members") {
      return json(res, 403, {
        ok: false,
        reason: "not_yours",
        message: "This project belongs to another account. Ask its owner to add you by email.",
      });
    }

    if (id && action === "messages" && req.method === "POST") {
      if (!withinRateLimit(`workspace-message:${caller}`)) {
        return json(res, 429, { ok: false, message: "Too many messages from this client." });
      }
      const body = await readJsonBody<{
        prompt?: unknown;
        context?: unknown;
        model?: unknown;
        plan?: unknown;
        env?: unknown;
        images?: unknown;
        proxy?: unknown;
        by?: unknown;
        withheld?: unknown;
      }>(req, 12_000_000);
      if (!body.ok) return json(res, body.status, { ok: false, message: body.message });
      const sentEnv =
        body.value.env && typeof body.value.env === "object"
          ? connectorEnv(body.value.env as Record<string, string>)
          : undefined;
      // Connected accounts for this turn; only known variables survive, only
      // the owner's (a builder's tokens never go into a machine somebody else
      // controls), and only while nobody else builds here: a builder's
      // commands run as the same user in the same machine, where a process
      // the owner's turn left running still holds them.
      const accountsAllowed = role === "owner" && !workspaceMembers(id)?.collaborators.length;
      const sent = sendWorkspaceMessage(
        id,
        typeof body.value.prompt === "string" ? body.value.prompt : "",
        {
          context: typeof body.value.context === "string" ? body.value.context : undefined,
          // Checked against the model list when the turn starts; an unknown
          // one ends the turn with a reason rather than running something else.
          model: typeof body.value.model === "string" ? body.value.model.slice(0, 60) : undefined,
          plan: body.value.plan === true,
          images: cleanImages(body.value.images),
          env: accountsAllowed ? sentEnv : undefined,
          // Not handed over: still named, so the agent can say why.
          withheld: accountsAllowed
            ? undefined
            : [
                ...providersOf(sentEnv),
                ...(Array.isArray(body.value.withheld)
                  ? body.value.withheld
                      .filter((n): n is string => typeof n === "string")
                      .slice(0, 10)
                  : []),
              ],
          proxy: proxyTarget(body.value.proxy),
          by: sender || undefined,
        },
      );
      if (!sent.ok) return json(res, sent.status, { ok: false, message: sent.message });
      return json(res, 200, { ok: true, workspace: workspaceView(sent.session) });
    }

    if (id && action === "unqueue" && req.method === "POST") {
      const body = await readJsonBody<{ queueId?: unknown }>(req, 10_000);
      if (!body.ok) return json(res, body.status, { ok: false, message: body.message });
      const queueId = typeof body.value.queueId === "string" ? body.value.queueId : "";
      const removed = unqueueMessage(id, queueId);
      const session = getWorkspace(id);
      return json(res, removed ? 200 : 404, {
        ok: removed,
        ...(session ? { workspace: workspaceView(session) } : {}),
      });
    }

    if (id && action === "cancel" && req.method === "POST") {
      const cancelled = cancelWorkspace(id);
      return json(res, cancelled ? 200 : 404, { ok: cancelled });
    }

    if (id && action === "preview" && req.method === "POST") {
      const started = startWorkspacePreview(id);
      if (!started.ok) return json(res, started.status, { ok: false, message: started.message });
      return json(res, 200, { ok: true, workspace: workspaceView(started.session) });
    }

    if (id && action === "shot" && req.method === "GET") {
      const name = path.split("/").pop() ?? "";
      const data = workspaceShot(id, name);
      if (!data) return json(res, 404, { ok: false, message: "No such screenshot." });
      return json(res, 200, { ok: true, data });
    }

    // A file the agent shared in the chat, streamed with byte ranges so a
    // video can be played and sought without being read whole.
    if (id && action === "media" && req.method === "GET") {
      const found = workspaceMedia(id, path.split("/").pop() ?? "");
      if (!found) return json(res, 404, { ok: false, message: "That file is no longer here." });
      return sendMedia(req, res, found.path, found.media);
    }

    if (id && action === "preview" && req.method === "GET") {
      const dist = previewDist(id);
      if (!dist) return json(res, 404, { ok: false, message: "No preview has been built." });
      // Images and fonts travel beside the text, as base64: all of them when
      // the site is publishing (?all=1), within a browser response otherwise.
      const all = new URL(req.url ?? "/", "http://runner").searchParams.get("all") === "1";
      return json(res, 200, {
        ok: true,
        dist,
        assets: previewAssets(id, all ? MAX_ASSETS_PUBLISH : undefined),
      });
    }

    // Who builds on a workspace. The wallet asking comes in the owner header,
    // set by DevStation's server from the signed claim, never by the browser.
    if (id && action === "members") {
      const wallet = String(req.headers["x-devstation-owner"] ?? "").slice(0, 100);
      const members = workspaceMembers(id);
      if (!members) return json(res, 404, { ok: false, message: "That workspace is gone." });
      if (req.method === "GET") {
        return json(res, 200, { ok: true, role: workspaceRole(id, wallet), ...members });
      }
      if (req.method === "POST") {
        const body = await readJsonBody<{ wallet?: unknown; remove?: unknown }>(req, 2_000);
        if (!body.ok) return json(res, body.status, { ok: false, message: body.message });
        const changed = setCollaborator(
          id,
          wallet,
          String(body.value.wallet ?? ""),
          body.value.remove !== true,
        );
        if (!changed.ok) return json(res, changed.status, { ok: false, message: changed.message });
        return json(res, 200, {
          ok: true,
          role: "owner",
          owner: members.owner,
          collaborators: changed.collaborators,
        });
      }
      return json(res, 405, { ok: false, message: "Method not allowed" });
    }

    if (id && action === "files" && req.method === "GET") {
      const files = workspaceFiles(id);
      if (!files) return json(res, 404, { ok: false, message: "That workspace is gone." });
      return json(res, 200, { ok: true, files });
    }

    if (id && !action && req.method === "GET") {
      const session = getWorkspace(id);
      if (!session) return json(res, 404, { ok: false, message: "That workspace is gone." });
      return json(res, 200, { ok: true, workspace: workspaceView(session) });
    }

    return json(res, 404, { ok: false, message: "Not found" });
  }

  return json(res, 404, { ok: false, message: "Not found" });
}

// A handler that throws used to reject the request callback's promise with
// nothing attached, and an unhandled rejection takes the whole process down:
// every job in flight, every waiting approval, for one bad request. Caught
// here, logged, and answered with a 500 that names nothing internal.
const server = createServer((req, res) => {
  route(req, res).catch((err: unknown) => {
    console.error(`[runner] ${req.method} ${req.url} failed:`, err);
    if (res.headersSent) return void res.destroy();
    json(res, 500, { ok: false, message: "The runner hit an internal error." });
  });
});

// Anything that still escapes (a timer, a stream callback) is logged rather
// than allowed to end the process.
process.on("unhandledRejection", (reason) => {
  console.error("[runner] unhandled rejection:", reason);
});
process.on("uncaughtException", (err) => {
  console.error("[runner] uncaught exception:", err);
});

// Loopback by default, and deliberately.
//
// node's listen() with no host binds every interface, which on a VPS with no
// firewall means this is on the public internet: an endpoint that runs
// arbitrary code, guarded by one shared bearer token. That is not a default
// anyone should have to opt out of. Set RUNNER_HOST=0.0.0.0 only behind a
// reverse proxy that terminates TLS and does its own authentication.
// Before the first request, so a grant or a question written by the process
// that just died is read back rather than silently starting empty.
initWorkspaceStore();

server.listen(PORT, HOST, () => {
  console.log(`[runner] listening on ${HOST}:${PORT} auth=${TOKEN ? "on" : "MISSING"}`);
});

/** Where this turn reaches a model: DevStation's proxy and the turn's pass. */
function proxyTarget(value: unknown): { url: string; token: string } | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { url, token } = value as { url?: unknown; token?: unknown };
  if (typeof url !== "string" || typeof token !== "string") return undefined;
  if (!/^https?:\/\/[^/]+\/api\/model$/.test(url) || token.length > 4000) return undefined;
  return { url, token };
}
