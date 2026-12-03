// Answering a request for <name>.<apps domain> from the published-apps
// store, before any console page or API runs: an app's hostname serves that
// app and nothing else.

import { APPS_DOMAIN, CONSOLE_ORIGIN } from "@/lib/site-hosts";
import { appRequestPath, slugFromHost } from "./sites";
import { serveSiteFile, siteStore } from "./sites.server";
import { serveAgentSite } from "@/lib/hosting/serve.server";

/**
 * The published app a request is for, or null when it is for DevStation.
 *
 * Decided by the host the request was actually made to (the request URL,
 * which Netlify builds from the Host header), never X-Forwarded-Host: that
 * header is the client's to write, and believing it let any request to
 * console.devstation.online be answered as somebody's app, or the reverse.
 */
export function publishedAppSlug(request: Request, domain = APPS_DOMAIN): string | null {
  return slugFromHost(new URL(request.url).host, domain);
}

const page = (status: number, title: string, text: string) =>
  new Response(
    `<!doctype html><meta charset=utf-8><title>${title}</title><body style="font:16px system-ui;margin:20vh auto;max-width:28rem;text-align:center;color:#334"><h1 style="font-weight:600">${title}</h1><p>${text}</p>`,
    { status, headers: { "content-type": "text/html; charset=utf-8" } },
  );
const noApp = () =>
  page(
    404,
    "Nothing here yet",
    `No app is published at this address. Publish one from <a href="${CONSOLE_ORIGIN}">DevStation</a>.`,
  );
const noFile = () => page(404, "Not found", "This app has no page or file at this address.");

/** What every answer from a published app carries. User-published content:
 *  keep it from being read as something else, and only DevStation itself
 *  may frame it (no clickjacking). */
const APP_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": `frame-ancestors 'self' ${CONSOLE_ORIGIN}`,
  "cache-control": "public, max-age=60",
};

export async function servePublishedApp(request: Request, slug: string): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response("Method not allowed", { status: 405 });
  const store = await siteStore();
  if (!store) return new Response("Publishing is not available.", { status: 503 });
  const url = new URL(request.url);
  const path = appRequestPath(url.pathname);
  const file = await serveSiteFile(store, slug, path);
  if (!file) {
    // Not an app published from the console: perhaps one the Coding Agent
    // published (lib/hosting), which keeps its files in its own storage.
    const agent = await serveAgentSite(slug, request, path);
    if (!agent) return noApp();
    agent.headers.set("content-security-policy", APP_HEADERS["content-security-policy"]);
    return agent;
  }
  if (file.kind === "missing") return noFile();
  if (file.kind === "redirect") {
    return new Response(null, {
      status: 301,
      headers: { ...APP_HEADERS, location: `${file.location}${url.search}` },
    });
  }
  return new Response(request.method === "HEAD" ? null : file.body, {
    status: file.status,
    headers: { ...APP_HEADERS, "content-type": file.contentType },
  });
}
