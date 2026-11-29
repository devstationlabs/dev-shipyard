// Refusing state-changing requests that another site's page sent.
//
// The console's cookies (the wallet grant, the GitHub session) are
// SameSite=Lax. That stops a third-party site, but not a sibling: published
// apps are served from <slug>.devstation.online, the same registrable domain
// as the console, so to the browser they are same-SITE and the cookies go
// along on their POSTs. A published app could therefore have every visitor's
// browser call /api/github/push with that visitor's session.
//
// Origin is set by the browser and cannot be changed by page script, so a
// request whose Origin is not this host is refused. Fetch metadata is used as
// well, for the browsers that send it. A request with neither header did not
// come from a browser page and carries no victim's cookies, so it is left to
// the route's own authentication.

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** The host this request was addressed to, as the client saw it. */
function requestHost(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  return (forwarded || request.headers.get("host") || new URL(request.url).host).toLowerCase();
}

/** Extra origins allowed to call the API, comma-separated (for a preview
 *  domain in front of the same deployment). Never a wildcard. */
function allowedOrigins(): Set<string> {
  return new Set(
    (process.env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((o) => o.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function crossSiteProblem(request: Request): string | null {
  if (SAFE_METHODS.has(request.method.toUpperCase())) return null;

  const origin = request.headers.get("origin");
  if (origin && origin !== "null") {
    let host: string;
    try {
      host = new URL(origin).host.toLowerCase();
    } catch {
      return "The request's origin could not be read.";
    }
    if (host !== requestHost(request) && !allowedOrigins().has(origin.toLowerCase())) {
      return `Requests from ${origin} are not accepted.`;
    }
    return null;
  }
  // "null" is what a sandboxed iframe or a data: URL sends: never ours.
  if (origin === "null") return "Requests from an opaque origin are not accepted.";

  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return "Cross-site requests are not accepted.";
  }
  return null;
}
