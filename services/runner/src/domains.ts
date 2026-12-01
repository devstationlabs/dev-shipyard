// The domains the runner answers for, from its environment, so it can run
// under a QIE domain (or a staging host) without code changes.
//
//   APPS_DOMAIN     published apps are served at <name>.<APPS_DOMAIN>
//   PUBLIC_DOMAIN   DevStation's own site, for links and email
//   CONSOLE_ORIGIN  the console, the one page allowed to frame a published app
//
// Each defaults to the production deployment.

const clean = (v: string | undefined) => (v ?? "").trim().toLowerCase().replace(/\/+$/, "");

export function appsDomain(env: NodeJS.ProcessEnv = process.env): string {
  return clean(env.APPS_DOMAIN) || clean(env.PUBLIC_DOMAIN) || "devstation.online";
}

export function publicSiteUrl(env: NodeJS.ProcessEnv = process.env): string {
  return `https://${clean(env.PUBLIC_DOMAIN) || "devstation.online"}`;
}

export function consoleOrigin(env: NodeJS.ProcessEnv = process.env): string {
  return clean(env.CONSOLE_ORIGIN) || "https://console.devstation.online";
}
