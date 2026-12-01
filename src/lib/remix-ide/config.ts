// Where DevStation serves the Remix IDE, and which console pages may host it.
//
// Remix runs inside the console (LaunchKit → Remix IDE) but is served from a
// SEPARATE origin, never the console's own: the DevStation wallet keeps its
// encrypted key, and the device key that unlocks an instant wallet, in the
// console origin's storage, and Remix is a large third-party app that loads
// more third-party code. On its own origin none of that can reach the wallet.
// The two talk only through postMessage, with both ends checking origins (see
// bridge-script.ts and lib/remix-ide/rpc.ts).
//
// Remix must sit at the root of its origin: its bundles load chunks, themes
// and plugins by absolute path ("/9059.js", "/assets/css/..."), so a sub-path
// on the console host would not work even if it were safe.
//
//   REMIX_IDE_ORIGIN    e.g. https://devstation-labs-app.netlify.app
//   REMIX_IDE_PARENTS   comma-separated console origins allowed to embed it
//
// Without REMIX_IDE_ORIGIN: the production site uses its netlify.app address
// (the same deployment under a second name); a Vercel preview uses its branch
// address, with the console opened at the deployment address. Anything else
// has no Remix host, and the console embeds Remix's public site without the
// DevStation wallet.

import { PUBLIC_SITE_URL, ROOT_DOMAIN } from "@/lib/site-hosts";

/** Remix's own deployment, which DevStation's Remix host serves from. */
export const REMIX_UPSTREAM = "https://app.remix.live";

/** The production site's second address: same Netlify site, its own origin. */
export const PRODUCTION_REMIX_ORIGIN = "https://devstation-labs-app.netlify.app";

export interface RemixIdeConfig {
  /** https://host[:port], no trailing slash. */
  origin: string;
  /** host[:port], lower case: what a request's URL is matched against. */
  host: string;
  /** Console origins allowed to embed Remix and receive its wallet requests. */
  parents: string[];
}

type Env = Record<string, string | undefined>;

function cleanOrigin(value: string | undefined): string | null {
  if (!value) return null;
  const raw = value.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function remixIdeConfig(
  env: Env = typeof process !== "undefined" ? process.env : {},
  rootDomain: string = ROOT_DOMAIN,
): RemixIdeConfig | null {
  const preview = env.VERCEL_ENV === "preview";
  const origin =
    cleanOrigin(env.REMIX_IDE_ORIGIN) ??
    (preview ? cleanOrigin(env.VERCEL_BRANCH_URL) : null) ??
    (rootDomain === "devstation.online" ? PRODUCTION_REMIX_ORIGIN : null);
  if (!origin) return null;

  const listed = (env.REMIX_IDE_PARENTS ?? "")
    .split(",")
    .map((v) => cleanOrigin(v))
    .filter((v): v is string => !!v);
  // The console: console.<root> and the bare root (which redirects there), or
  // the single public host when there is no root domain.
  const defaults = rootDomain
    ? [`https://console.${rootDomain}`, `https://${rootDomain}`]
    : [PUBLIC_SITE_URL.toLowerCase()];
  if (preview) {
    const deployment = cleanOrigin(env.VERCEL_URL);
    if (deployment) defaults.push(deployment);
  }
  const parents = [...new Set(listed.length ? listed : defaults)].filter((p) => p !== origin);
  if (!parents.length) return null;

  return { origin, host: new URL(origin).host, parents };
}

/** The host a request was sent to: behind a proxy or CDN the original host
 *  is in x-forwarded-host (the same rule as lib/current-host.ts). */
export function requestHost(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  return (forwarded || request.headers.get("host") || new URL(request.url).host).toLowerCase();
}

/** True when this request is for the Remix host rather than the console. */
export function isRemixHostRequest(request: Request, config: RemixIdeConfig | null): boolean {
  return !!config && requestHost(request) === config.host;
}
