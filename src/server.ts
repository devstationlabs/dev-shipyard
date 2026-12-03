import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { crossSiteProblem } from "./lib/csrf.server";
import { scriptNonce, withFrameHeaders } from "./lib/security/frame-headers";
import { isRemixHostRequest, remixIdeConfig } from "./lib/remix-ide/config";
import { serveRemixHost } from "./lib/remix-ide/host.server";
import { publishedAppSlug, servePublishedApp } from "./lib/publish/serve.server";

// Read once: the Remix host is fixed for the life of a deployment.
const remixIde = remixIdeConfig();

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"}: try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!body.includes('"unhandled":true') || !body.includes('"message":"HTTPError"')) {
    return response;
  }

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    // DevStation's Remix address serves the Remix IDE and nothing else: no
    // console page, API or wallet ever runs on that origin.
    if (isRemixHostRequest(request, remixIde)) {
      return serveRemixHost(request, remixIde!);
    }
    // <name>.devstation.online is somebody's published app, served from the
    // published-apps store (lib/publish) and never a console page or API.
    const appSlug = publishedAppSlug(request);
    if (appSlug) return servePublishedApp(request, appSlug);
    // Before any route runs: a state-changing request sent by another
    // origin's page (including a published app on a sibling subdomain) is
    // refused here, once, rather than in each route. See csrf.server.ts.
    const crossSite = crossSiteProblem(request);
    if (crossSite) {
      return Response.json(
        { ok: false, reason: "cross_site", message: crossSite },
        { status: 403 },
      );
    }
    try {
      const handler = await getServerEntry();
      // The nonce every script on this page is rendered with (router.tsx reads
      // it from the request context) and that its policy names.
      const nonce = scriptNonce();
      const opts = { ...(env && typeof env === "object" ? env : {}), context: { nonce } };
      const response = await handler.fetch(request, opts, ctx);
      // Pages leave with frame headers (netlify.toml's only reach static files).
      return withFrameHeaders(
        await normalizeCatastrophicSsrResponse(response),
        new URL(request.url).pathname,
        nonce,
      );
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
