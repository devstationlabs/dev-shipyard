// Making <name>.<apps domain> reach this site.
//
// Netlify only routes a hostname to a site when the site lists it as a domain.
// A wildcard (*.devstation.online) cannot be added from the dashboard, so each
// published app's hostname is a domain alias, set through Netlify's API. DNS
// is already in place: a "*" CNAME to the site, and a wildcard certificate.
//
// Netlify keeps the aliases as one list, read and written whole: there is no
// call that adds or removes one. Two publishes that each read the list, add
// their own host and write it back drop each other's host. So nothing writes
// "my host" any more. Instead:
//
//   1. The apps that should have an address are one document, aliases/state
//      in the published-sites store, changed only by compare-and-swap. A
//      publish adds its name there, an unpublish takes its name out.
//   2. Then reconcile: read Netlify's list, keep every alias that is not an
//      app's (the console, hackathon, docs, ide...) as it is, make the app
//      aliases exactly the document's, write that, and read Netlify again to
//      check. If the list or the document moved meanwhile, do it again.
//
// Any publish or unpublish therefore converges the whole list, not just its
// own host, and the last writer always checks after its write: a host
// dropped by a slower writer's stale list is put back by whoever notices.
//
// Netlify caps the aliases a site may have. The exact number is not
// published, so the number of app addresses is NETLIFY_MAX_ALIASES (default
// 90), and a new app past it is refused before anything is spent.
//
// After a move to a new apps domain, LEGACY_APPS_DOMAIN names the old one.
// Each app then also keeps its old host (<name>.<old domain>) as an alias, so
// old links reach this site and the edge sends them on to the new host. That
// is two aliases per app, so the number of apps is half the cap. Should
// Netlify refuse the list with the old hosts in it (another site holds one of
// them), the old hosts are left as they are and only the new ones are set:
// an old link is never worth a new app's address.
//
// The site's own hosts that public/_redirects answers (www. and roots. on
// its domain, and after a move the old domain's console, docs, hackathon,
// ide, roots, www and bare hosts) are kept on the list too (siteHosts). Every reconcile
// puts back any that are missing, so nobody has to add them by hand.
//
// Needs NETLIFY_SITE_TOKEN: a token of the team that owns the site. The site
// is found by its id when Netlify provides one, else by its own domain.

import { UNCHANGED, type DocStore } from "@/lib/records/doc-store.server";
import { APPS_DOMAIN, PUBLIC_DOMAIN } from "@/lib/site-hosts";
import { normaliseSlug, slugFromHost } from "./sites";
import { readSite } from "./sites.server";

const API = "https://api.netlify.com/api/v1";
const STATE_KEY = "aliases/state";
export const DEFAULT_MAX_APP_ALIASES = 90;
const RECONCILE_TRIES = 6;

export type HostResult = { ok: true } | { ok: false; message: string };

interface Config {
  token: string;
  siteId: string;
}

function config(env: NodeJS.ProcessEnv = process.env, domain = PUBLIC_DOMAIN): Config | null {
  const token = env.NETLIFY_SITE_TOKEN || "";
  const runtime = (globalThis as { Netlify?: { context?: { site?: { id?: string } } } }).Netlify;
  const siteId = env.NETLIFY_SITE_ID || env.SITE_ID || runtime?.context?.site?.id || domain || "";
  return token && siteId ? { token, siteId } : null;
}

/** The apps domain used before a move (LEGACY_APPS_DOMAIN), or null when
 *  there is none or it is the current one. */
export function legacyAppsDomain(
  env: NodeJS.ProcessEnv = process.env,
  domain: string = APPS_DOMAIN,
): string | null {
  const legacy = (env.LEGACY_APPS_DOMAIN ?? "").trim().toLowerCase();
  return legacy && legacy !== domain.toLowerCase() ? legacy : null;
}

/** The hosts on the old domain that public/_redirects sends to the new one:
 *  the bare domain and these names on it. Each must be an alias of the site,
 *  or Netlify answers it with "Not Found" before any rule runs. */
export const LEGACY_SITE_LABELS = ["", "www", "console", "docs", "hackathon", "ide", "roots"];

/** The hosts on the site's own domain that public/_redirects answers: www.
 *  (to the bare domain) and roots. (the Coding Agent's address, to /agent). */
export const SITE_LABELS = ["www", "roots"];

/** DevStation's own hosts that must be aliases of the site: SITE_LABELS on
 *  its domain and, after a move, the old domain's hosts. Never removed by
 *  reconcileAppHosts: they are not app hosts. */
export function siteHosts(publicDomain: string, legacy: string | null): string[] {
  const domain = publicDomain.toLowerCase();
  const own = domain ? SITE_LABELS.map((l) => `${l}.${domain}`) : [];
  const old = legacy ? LEGACY_SITE_LABELS.map((l) => (l ? `${l}.${legacy}` : legacy)) : [];
  return [...new Set([...own, ...old])];
}

/** How many apps may have an address at once: the alias cap, halved while
 *  each app also keeps its old host. */
export function maxAppAliases(
  env: NodeJS.ProcessEnv = process.env,
  domain: string = APPS_DOMAIN,
): number {
  const n = Number.parseInt(env.NETLIFY_MAX_ALIASES ?? "", 10);
  const cap = Number.isFinite(n) && n > 0 ? n : DEFAULT_MAX_APP_ALIASES;
  return legacyAppsDomain(env, domain) ? Math.max(1, Math.floor(cap / 2)) : cap;
}

export function fullMessage(limit: number): string {
  return `DevStation can host ${limit} live apps right now; it is full. Try again later or contact us.`;
}

// --- The apps that should have an address ------------------------------------

interface AliasState {
  /** App names (not hostnames), so a change of apps domain needs no rewrite. */
  slugs: string[];
  updatedAt: number;
}

/**
 * The app names that should have an address. The first time, the document
 * is built from the sites that are live: the aliases Netlify already has were
 * added one by one before this document existed, and reconciling against an
 * empty document would take every one of them away.
 */
export async function desiredSlugs(store: DocStore): Promise<string[]> {
  const current = await store.get<AliasState>(STATE_KEY);
  if (current) return current.slugs;
  const keys = await store.list("site/");
  const live = await Promise.all(
    keys.map(async (k) => {
      const slug = k.slice("site/".length);
      return (await readSite(store, slug).catch(() => null)) ? slug : null;
    }),
  );
  const seeded = live.filter((s): s is string => !!s).sort();
  const saved = await store.updateIf<AliasState>(STATE_KEY, (cur) =>
    cur ? UNCHANGED : { slugs: seeded, updatedAt: Date.now() },
  );
  return saved?.slugs ?? seeded;
}

export type Claim = { ok: true } | { ok: false; full: true; limit: number; message: string };

/** Takes the names of sites that are no longer live out of the document.
 *  Run when it is full, which is when a stale name costs somebody a place. */
async function pruneDead(store: DocStore): Promise<void> {
  const slugs = await desiredSlugs(store);
  const dead = new Set<string>();
  // An app the Coding Agent published (lib/hosting) is not in this store but
  // has an address all the same: dead only if neither store has it, and
  // never on a lookup that failed. Loaded when needed: it is server-only.
  const { agentSiteOwner } = await import("@/lib/hosting/site-owner.server");
  await Promise.all(
    slugs.map(async (s) => {
      if ((await readSite(store, s).catch(() => undefined)) !== null) return;
      if ((await agentSiteOwner(s)) === null) dead.add(s);
    }),
  );
  if (dead.size === 0) return;
  await store.updateIf<AliasState>(STATE_KEY, (cur) =>
    cur ? { slugs: cur.slugs.filter((s) => !dead.has(s)), updatedAt: Date.now() } : UNCHANGED,
  );
}

/** Whether `slug` could have an address: it already has one, or there is
 *  room. Does not take the place (see claimAppHost). */
export async function capacityFor(store: DocStore, raw: string, limit: number): Promise<Claim> {
  const slug = normaliseSlug(raw);
  const check = async () => {
    const slugs = await desiredSlugs(store);
    return !slug || slugs.includes(slug) || slugs.length < limit;
  };
  if (await check()) return { ok: true };
  await pruneDead(store);
  if (await check()) return { ok: true };
  return { ok: false, full: true, limit, message: fullMessage(limit) };
}

/** Adds `slug` to the apps that should have an address, unless that would
 *  pass `limit`. Atomic: two new apps racing for the last place cannot both
 *  have it. */
export async function claimAppHost(store: DocStore, slug: string, limit: number): Promise<Claim> {
  await desiredSlugs(store);
  let full = false;
  const attempt = () =>
    store.updateIf<AliasState>(STATE_KEY, (cur) => {
      const slugs = cur?.slugs ?? [];
      full = false;
      if (slugs.includes(slug)) return UNCHANGED;
      if (slugs.length >= limit) {
        full = true;
        return UNCHANGED;
      }
      return { slugs: [...slugs, slug].sort(), updatedAt: Date.now() };
    });
  await attempt();
  if (full) {
    await pruneDead(store);
    await attempt();
  }
  return full ? { ok: false, full: true, limit, message: fullMessage(limit) } : { ok: true };
}

/** Takes `slug` out of the apps that should have an address. */
export async function releaseAppHost(store: DocStore, slug: string): Promise<void> {
  await desiredSlugs(store);
  await store.updateIf<AliasState>(STATE_KEY, (cur) =>
    cur?.slugs.includes(slug)
      ? { slugs: cur.slugs.filter((s) => s !== slug), updatedAt: Date.now() }
      : UNCHANGED,
  );
}

// --- Netlify's list -----------------------------------------------------------

/** Pure: the alias list that keeps every alias that is not an app's (on any
 *  of `domains`), and has exactly the wanted app hosts. Existing entries keep
 *  their order. */
export function targetAliases(
  current: string[],
  want: Set<string>,
  domains: string | readonly string[],
): string[] {
  const list = typeof domains === "string" ? [domains] : domains;
  const isApp = (h: string) => list.some((d) => slugFromHost(h, d) !== null);
  const kept = current.filter((h) => !isApp(h) || want.has(h));
  const added = [...want].filter((h) => !kept.includes(h)).sort();
  return [...new Set([...kept, ...added])];
}

const sameSet = (a: string[], b: string[]) => {
  const x = new Set(a);
  const y = new Set(b);
  return x.size === y.size && [...x].every((h) => y.has(h));
};

export interface ReconcileResult {
  ok: boolean;
  message?: string;
  /** Netlify's list as last read, lowercase. */
  aliases?: string[];
}

/**
 * Makes Netlify's alias list match the document, and checks that it does.
 * Idempotent: safe to run from any publish or unpublish, any number of times.
 */
export async function reconcileAppHosts(
  store: DocStore,
  domain: string,
  fetchImpl: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env,
  publicDomain: string = PUBLIC_DOMAIN,
): Promise<ReconcileResult> {
  const cfg = config(env);
  if (!cfg)
    return {
      ok: false,
      message: "This deployment cannot register app addresses (no Netlify token or site id).",
    };
  const headers = { authorization: `Bearer ${cfg.token}`, "content-type": "application/json" };
  const url = `${API}/sites/${encodeURIComponent(cfg.siteId)}`;
  // The site's primary domain is not an alias, and Netlify refuses it as one.
  let primary = "";
  const read = async (): Promise<string[] | string> => {
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(10_000) }).catch(
      () => null,
    );
    if (!res || !res.ok)
      return `Netlify did not answer for this site (${res?.status ?? "no response"}).`;
    const site = (await res.json().catch(() => null)) as {
      domain_aliases?: string[];
      custom_domain?: string | null;
    } | null;
    primary = (site?.custom_domain ?? "").toLowerCase();
    return (site?.domain_aliases ?? []).map((d) => d.toLowerCase());
  };

  const legacy = legacyAppsDomain(env, domain);
  // What this run sets, from the most to the least. Should Netlify refuse the
  // list (another site holds one of the hosts), the run steps down a level:
  //   2: the apps on both domains, the site's own hosts on both domains
  //   1: the apps on the current domain, the site's own hosts on it
  //   0: the apps on the current domain only
  // An old link or a www. host is never worth a new app's address.
  let level = legacy ? 2 : 1;
  const domains = () => (level === 2 && legacy ? [domain, legacy] : [domain]);
  const required = () => (level === 0 ? [] : siteHosts(publicDomain, level === 2 ? legacy : null));
  const wanted = async () =>
    new Set(
      (await desiredSlugs(store)).flatMap((s) => domains().map((d) => `${s}.${d}`.toLowerCase())),
    );
  const plan = (current: string[], want: Set<string>) => {
    const target = targetAliases(current, want, domains());
    const missing = required().filter((h) => h !== primary && !target.includes(h));
    return [...target, ...missing];
  };

  let last: string[] | undefined;
  for (let attempt = 0; attempt < RECONCILE_TRIES; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 50 * attempt + Math.random() * 150));
    const want = await wanted();
    const current = await read();
    if (typeof current === "string") return { ok: false, message: current, aliases: last };
    last = current;
    const target = plan(current, want);
    if (sameSet(current, target)) return { ok: true, aliases: current };

    const put = await fetchImpl(url, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ domain_aliases: target }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!put)
      return { ok: false, message: "Netlify could not be reached to register the address." };
    if (!put.ok) {
      const body = (await put.json().catch(() => null)) as { message?: string } | null;
      if (level > 0) {
        console.warn(
          `[devstation] Netlify refused the domain list (${body?.message ?? put.status}); trying with fewer hosts`,
        );
        level -= 1;
        continue;
      }
      return {
        ok: false,
        message: `Netlify refused the address list: ${body?.message ?? put.status}`,
        aliases: last,
      };
    }

    // Check against what is wanted NOW: a publish that landed while this one
    // was writing is in the document, and if this write dropped its host,
    // the next round puts it back.
    const after = await read();
    if (typeof after === "string") return { ok: false, message: after, aliases: last };
    last = after;
    const latest = await wanted();
    if (sameSet(after, plan(after, latest))) return { ok: true, aliases: after };
  }
  return {
    ok: false,
    message: "The address list kept changing while it was written. Publish again.",
    aliases: last,
  };
}

/**
 * Gives an app its address: takes a place for it, then reconciles. Counts
 * as done when the whole list settled, or at least this app's host is on it.
 */
export async function addAppHost(
  store: DocStore,
  slug: string,
  domain: string,
  opts: { fetchImpl?: typeof fetch; env?: NodeJS.ProcessEnv } = {},
): Promise<HostResult & { full?: boolean }> {
  const env = opts.env ?? process.env;
  const claim = await claimAppHost(store, slug, maxAppAliases(env));
  if (!claim.ok) return { ok: false, full: true, message: claim.message };
  const r = await reconcileAppHosts(store, domain, opts.fetchImpl, env);
  if (r.ok || r.aliases?.includes(`${slug}.${domain}`.toLowerCase())) return { ok: true };
  return { ok: false, message: r.message ?? "The address could not be registered." };
}

/** Takes an app's address away, and reconciles the rest while at it. */
export async function removeAppHost(
  store: DocStore,
  slug: string,
  domain: string,
  opts: { fetchImpl?: typeof fetch; env?: NodeJS.ProcessEnv } = {},
): Promise<HostResult> {
  await releaseAppHost(store, slug);
  const r = await reconcileAppHosts(store, domain, opts.fetchImpl, opts.env);
  const host = `${slug}.${domain}`.toLowerCase();
  if (r.ok || (r.aliases && !r.aliases.includes(host))) return { ok: true };
  return { ok: false, message: r.message ?? "The address could not be removed." };
}

/** Whether this is a Netlify deployment, where an app's address opens only
 *  once the site lists it as an alias. */
export function onNetlify(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!(env.NETLIFY || env.SITE_ID || env.AWS_LAMBDA_FUNCTION_NAME);
}

/** Only on a Netlify deployment: elsewhere (tests, local) there is no site
 *  to register with, and the app is served by host anyway. */
export function registersHosts(env: NodeJS.ProcessEnv = process.env): boolean {
  return onNetlify(env) && !!env.NETLIFY_SITE_TOKEN;
}

let checked: { at: number; value: AddressCheck } | null = null;
export type AddressCheck = "ready" | "no_token" | "no_access";

/** Whether this deployment can register app addresses: its token can read
 *  the site. Says nothing about the token itself. Cached for ten minutes. */
export async function addressCheck(
  fetchImpl: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env,
): Promise<AddressCheck> {
  if (checked && Date.now() - checked.at < 600_000) return checked.value;
  const cfg = config(env);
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

/** Forget the cached addressCheck answer (tests). */
export function resetAddressCheck(): void {
  checked = null;
}
