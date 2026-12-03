// Published apps' hosts never get DevStation's own static files.
//
// Netlify answers a request from dist/ (the console's build: sw.js, icons,
// manifest.webmanifest, /_ds/*) before the server function runs, on EVERY
// hostname of the site. So orbit.devstation.online/sw.js was DevStation's
// service worker, not orbit's file, and an app could not have its own
// /favicon.svg or /robots.txt. public/_redirects cannot help: its rules
// match one host each, and app hosts are a wildcard.
//
// This edge function runs before static files. For an app's host (one label
// under the apps domain that is not reserved: slugFromHost, the very rule the
// server uses) it rewrites the request to /__ds_app/<path>, a path no static
// file has, so it falls through to the server function, which takes the
// prefix off again (src/lib/publish/serve.server.ts). Every other host (the
// landing page, console, docs, hackathon, ide) is passed on untouched, but
// roots.<root>, the Coding Agent's old site, is sent to console.<root>/agent.
//
// Netlify finds it by its folder (netlify/edge-functions, the default) and
// routes it by the `config` below. Deliberately tiny: no dependencies, one
// import of a file that itself imports nothing.

import { edgeRewrite } from "../../src/lib/publish/sites.ts";
import { rootsRedirect } from "../../src/lib/coding-agent/roots-redirect.ts";

declare const Netlify: { env: { get(name: string): string | undefined } } | undefined;

/** The apps domain, as src/lib/site-hosts.ts works it out at build time:
 *  the same variables, read here at run time. */
export function appsDomain(get: (name: string) => string | undefined = netlifyEnv): string {
  const pick = (name: string) => (get(name) ?? "").trim().toLowerCase();
  return pick("VITE_APPS_DOMAIN") || pick("VITE_ROOT_DOMAIN") || "devstation.online";
}

function netlifyEnv(name: string): string | undefined {
  return typeof Netlify === "undefined" ? undefined : Netlify.env.get(name);
}

/** The root domain, for the old Coding Agent host (roots.<root>). */
export function rootDomain(get: (name: string) => string | undefined = netlifyEnv): string {
  return (get("VITE_ROOT_DOMAIN") ?? "").trim().toLowerCase() || "devstation.online";
}

export default function appHosts(request: Request): URL | Response | undefined {
  const url = new URL(request.url);
  // The Coding Agent's old site moved into the console (/agent).
  const moved = rootsRedirect(url, rootDomain());
  if (moved) return Response.redirect(moved, 301);
  const target = edgeRewrite(url, appsDomain());
  // A URL is a rewrite (200, the address bar unchanged); undefined passes the
  // request on as if this function were not here.
  return target ? new URL(target, request.url) : undefined;
}

export const config = { path: "/*", excludedPath: ["/.netlify/*"] };
