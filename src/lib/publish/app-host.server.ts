// Making <name>.devstation.online reach this site.
//
// Netlify only routes a hostname to a site when the site lists it as a domain.
// A wildcard (*.devstation.online) cannot be added from the dashboard, so each
// published app's hostname is added as a domain alias through Netlify's API
// when it is published, and removed when it is taken down. DNS is already in
// place: a "*" CNAME to the site, and Netlify DNS's wildcard certificate.
//
// Needs a Netlify token of the team that owns the site: NETLIFY_SITE_TOKEN,
// else NETLIFY_AUTH_TOKEN (which /api/apps-deploy also uses, and may belong to
// another account). The site
// is found by its id when Netlify provides one, else by its own domain:
// Netlify's API takes either.

const API = "https://api.netlify.com/api/v1";

export type HostResult = { ok: true } | { ok: false; message: string };

interface Config {
  token: string;
  siteId: string;
}

function config(env: NodeJS.ProcessEnv = process.env, domain = ""): Config | null {
  const token = env.NETLIFY_SITE_TOKEN || env.NETLIFY_AUTH_TOKEN || "";
  const runtime = (globalThis as { Netlify?: { context?: { site?: { id?: string } } } }).Netlify;
  const siteId = env.NETLIFY_SITE_ID || env.SITE_ID || runtime?.context?.site?.id || domain || "";
  return token && siteId ? { token, siteId } : null;
}

/** Adds or removes one hostname from the site's aliases. The list is read
 *  and written whole (Netlify has no per-alias call), so a lost race is
 *  retried after re-reading. */
async function changeAliases(
  host: string,
  want: boolean,
  fetchImpl: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env,
): Promise<HostResult> {
  const cfg = config(env, host.split(".").slice(1).join("."));
  if (!cfg)
    return {
      ok: false,
      message: "This deployment cannot register app addresses (no Netlify token or site id).",
    };
  const headers = {
    authorization: `Bearer ${cfg.token}`,
    "content-type": "application/json",
  };
  const url = `${API}/sites/${encodeURIComponent(cfg.siteId)}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(10_000) }).catch(
      () => null,
    );
    if (!res || !res.ok)
      return {
        ok: false,
        message: `Netlify did not answer for this site (${res?.status ?? "no response"}).`,
      };
    const site = (await res.json().catch(() => null)) as { domain_aliases?: string[] } | null;
    const current = (site?.domain_aliases ?? []).map((d) => d.toLowerCase());
    const has = current.includes(host);
    if (has === want) return { ok: true };
    const next = want ? [...current, host] : current.filter((d) => d !== host);
    const put = await fetchImpl(url, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ domain_aliases: next }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!put)
      return { ok: false, message: "Netlify could not be reached to register the address." };
    if (!put.ok) {
      const body = (await put.json().catch(() => null)) as {
        message?: string;
        errors?: unknown;
      } | null;
      return {
        ok: false,
        message: `Netlify refused the address: ${body?.message ?? put.status}`,
      };
    }
    const saved = ((await put.json().catch(() => null)) as { domain_aliases?: string[] } | null)
      ?.domain_aliases;
    if (!saved || saved.map((d) => d.toLowerCase()).includes(host) === want) return { ok: true };
    // Someone else's change landed in between: read again.
  }
  return { ok: false, message: "The address could not be registered. Publish again." };
}

export function addAppHost(
  host: string,
  fetchImpl?: typeof fetch,
  env?: NodeJS.ProcessEnv,
): Promise<HostResult> {
  return changeAliases(host.toLowerCase(), true, fetchImpl, env);
}

export function removeAppHost(
  host: string,
  fetchImpl?: typeof fetch,
  env?: NodeJS.ProcessEnv,
): Promise<HostResult> {
  return changeAliases(host.toLowerCase(), false, fetchImpl, env);
}

/** Only on a Netlify deployment: elsewhere (tests, local) there is no site
 *  to register with, and the app is served by host anyway. */
export function registersHosts(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    !!(env.NETLIFY || env.SITE_ID || env.AWS_LAMBDA_FUNCTION_NAME) &&
    !!(env.NETLIFY_SITE_TOKEN || env.NETLIFY_AUTH_TOKEN)
  );
}

let checked: { at: number; value: AddressCheck } | null = null;
export type AddressCheck = "ready" | "no_token" | "no_access";

/** Whether this deployment can register app addresses: its token can read
 *  the site. Says nothing about the token itself. Cached for ten minutes. */
export async function addressCheck(
  fetchImpl: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env,
  domain = "devstation.online",
): Promise<AddressCheck> {
  if (checked && Date.now() - checked.at < 600_000) return checked.value;
  const cfg = config(env, domain);
  let value: AddressCheck = "no_token";
  if (cfg) {
    const res = await fetchImpl(`${API}/sites/${encodeURIComponent(cfg.siteId)}`, {
      headers: { authorization: `Bearer ${cfg.token}` },
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    value = res?.ok ? "ready" : "no_access";
  }
  checked = { at: Date.now(), value };
  return value;
}
