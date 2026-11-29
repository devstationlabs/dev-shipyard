// The host a request was really addressed to, for security decisions.
//
// X-Forwarded-Host is not used. A browser page cannot set it cross-origin, but
// a script calling the API directly can, and the sign-in check compared the
// signed domain against it: a signature phished on evil.example verified once
// the attacker sent `X-Forwarded-Host: evil.example`. The Host header (and the
// URL built from it) is what the hosting platform routed on, so a request for
// another site never reaches this deployment with this host.
//
// PUBLIC_ORIGINS (comma-separated, e.g. https://console.devstation.online)
// pins the accepted hosts explicitly. When it is set, nothing else counts.

export function configuredHosts(): Set<string> {
  const hosts = new Set<string>();
  for (const raw of (process.env.PUBLIC_ORIGINS ?? "").split(",")) {
    const value = raw.trim();
    if (!value) continue;
    try {
      hosts.add(new URL(value.includes("://") ? value : `https://${value}`).host.toLowerCase());
    } catch {
      /* ignore a malformed entry rather than accept everything */
    }
  }
  return hosts;
}

/** Hosts this request may legitimately be for. */
export function trustedHosts(request: Request): Set<string> {
  const configured = configuredHosts();
  if (configured.size > 0) return configured;
  const hosts = new Set<string>();
  try {
    hosts.add(new URL(request.url).host.toLowerCase());
  } catch {
    /* no URL host */
  }
  const header = request.headers.get("host");
  if (header) hosts.add(header.trim().toLowerCase());
  return hosts;
}
