// Answering a request for <name>.devstation.online from the published-apps
// store, before any console page or API runs: an app's hostname serves that
// app and nothing else.

import { APPS_DOMAIN, CONSOLE_ORIGIN } from "@/lib/site-hosts";
import { slugFromHost } from "./sites";
import { serveSiteFile, siteStore } from "./sites.server";

/** The published app a request is for, or null when it is for DevStation. */
export function publishedAppSlug(request: Request, domain = APPS_DOMAIN): string | null {
  const host = request.headers.get("x-forwarded-host") ?? new URL(request.url).host;
  return slugFromHost(host, domain);
}

const notFound = () =>
  new Response(
    '<!doctype html><meta charset=utf-8><title>Not found</title><body style="font:16px system-ui;margin:20vh auto;max-width:28rem;text-align:center;color:#334"><h1 style="font-weight:600">Nothing here yet</h1><p>No app is published at this address. Publish one from <a href="https://console.devstation.online">DevStation</a>.</p>',
    { status: 404, headers: { "content-type": "text/html; charset=utf-8" } },
  );

export async function servePublishedApp(request: Request, slug: string): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response("Method not allowed", { status: 405 });
  const store = await siteStore();
  if (!store) return new Response("Publishing is not available.", { status: 503 });
  const file = await serveSiteFile(store, slug, new URL(request.url).pathname);
  if (!file) return notFound();
  return new Response(request.method === "HEAD" ? null : file.body, {
    status: 200,
    headers: {
      "content-type": file.contentType,
      // User-published content: keep it from being read as something else,
      // and only DevStation itself may frame it (no clickjacking).
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "content-security-policy": `frame-ancestors 'self' ${CONSOLE_ORIGIN}`,
      "cache-control": "public, max-age=60",
    },
  });
}
