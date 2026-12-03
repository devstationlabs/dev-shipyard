// roots.devstation.online was the Coding Agent's own site. The agent now
// lives in the console at /agent, so every address on the old host moves
// there for good (301), keeping the page and the query: roots/credits is
// console/agent/credits, roots/?project=x is console/agent?project=x. Its
// docs pages go to the docs site.
//
// Imports nothing: Netlify's edge function (netlify/edge-functions/
// app-hosts.ts) runs it before any static file can answer on that host.

export function rootsRedirect(url: URL, root: string): string | null {
  const domain = root.trim().toLowerCase();
  if (!domain || url.hostname.toLowerCase() !== `roots.${domain}`) return null;
  const path = url.pathname;
  if (path === "/docs" || path.startsWith("/docs/")) {
    const rest = path.slice("/docs".length) || "/";
    return `https://docs.${domain}${rest === "/" ? "" : rest}${url.search}`;
  }
  return `https://console.${domain}/agent${path === "/" ? "" : path}${url.search}`;
}
