// DevStation's own database (Supabase), reached only from this server with
// the service role key. Plans, launch credits, every agent turn, daily site
// figures and connected accounts live there (supabase/migrations/), behind
// row level security with no policies: the public key cannot touch them.
//
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set on the host
// (Netlify), server-side only: never as VITE_ variables. Without them these
// helpers answer "not configured" and the features that need them say so.

const url = () => String(process.env.SUPABASE_URL ?? "").replace(/\/+$/, "");
const key = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();

export function dbConfigured(): boolean {
  return Boolean(url() && key());
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  const k = key();
  return {
    apikey: k,
    // A legacy service_role key is a JWT and goes in Authorization as well;
    // a new sb_secret_ key is sent as the apikey alone.
    ...(k.startsWith("sb_secret_") ? {} : { authorization: `Bearer ${k}` }),
    "content-type": "application/json",
    ...extra,
  };
}

/** What the configured key is, without revealing it. Only two are right for
 *  this server: a secret key (sb_secret_…) or a legacy service_role JWT. */
export type KeyKind = "secret" | "service_role" | "anon" | "publishable" | "not_a_key" | "missing";

export function keyKind(k: string = key()): KeyKind {
  if (!k) return "missing";
  if (k.startsWith("sb_secret_")) return "secret";
  if (k.startsWith("sb_publishable_")) return "publishable";
  const parts = k.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as {
        role?: unknown;
      };
      if (payload.role === "service_role") return "service_role";
      if (payload.role === "anon") return "anon";
    } catch {
      /* not a JWT */
    }
  }
  // Anything else, the JWT signing secret included (a long base64 string),
  // is not something Supabase accepts as an API key.
  return "not_a_key";
}

export const KEY_FIX =
  "Set SUPABASE_SERVICE_ROLE_KEY in Netlify to the project's secret key (Supabase: Project Settings, API Keys, Secret keys: sb_secret_…), then redeploy.";

/** Whether the database accepts this server's key: one cheap request. */
export async function probeDb(
  env: NodeJS.ProcessEnv = process.env,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: boolean; detail: string }> {
  const base = String(env.SUPABASE_URL ?? "").replace(/\/+$/, "");
  const k = String(env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  const kind = keyKind(k);
  if (kind === "missing")
    return { ok: false, detail: `SUPABASE_SERVICE_ROLE_KEY is not set. ${KEY_FIX}` };
  if (kind === "anon" || kind === "publishable") {
    return {
      ok: false,
      detail: `SUPABASE_SERVICE_ROLE_KEY holds the public key, which cannot read DevStation's tables. ${KEY_FIX}`,
    };
  }
  if (kind === "not_a_key") {
    return {
      ok: false,
      detail: `SUPABASE_SERVICE_ROLE_KEY is not an API key (the JWT signing secret is a common mix-up). ${KEY_FIX}`,
    };
  }
  if (!base) return { ok: false, detail: "SUPABASE_URL is not set." };
  try {
    const res = await fetcher(`${base}/rest/v1/platform_access?select=id&limit=1`, {
      method: "HEAD",
      headers: {
        apikey: k,
        ...(kind === "secret" ? {} : { authorization: `Bearer ${k}` }),
      },
      signal: AbortSignal.timeout(4_000),
    });
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        detail: `The database rejected SUPABASE_SERVICE_ROLE_KEY (${res.status}). ${KEY_FIX}`,
      };
    }
    if (!res.ok) return { ok: false, detail: `The database answered ${res.status}.` };
    return {
      ok: true,
      detail: kind === "secret" ? "connected (secret key)" : "connected (service_role key)",
    };
  } catch {
    return { ok: false, detail: "The database could not be reached." };
  }
}

export class DbError extends Error {}

async function call(path: string, init: RequestInit = {}): Promise<unknown> {
  if (!dbConfigured()) throw new DbError("The database is not configured.");
  const res = await fetch(`${url()}/rest/v1/${path}`, {
    ...init,
    headers: headers((init.headers as Record<string, string>) ?? {}),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  if (!res.ok) throw new DbError(`Database ${res.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

/** Call a database function. */
export function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  return call(`rpc/${name}`, { method: "POST", body: JSON.stringify(args) }) as Promise<T>;
}

/** Insert rows; with `ignoreDuplicates`, a row whose key exists is skipped.
 *  `onConflict` names that key (default: the primary key) and `upsertOn`
 *  merges into an existing row instead. */
export async function insert(
  table: string,
  rows: Record<string, unknown> | Record<string, unknown>[],
  opts: { ignoreDuplicates?: boolean; upsertOn?: string; onConflict?: string } = {},
): Promise<void> {
  const prefer = opts.upsertOn
    ? "resolution=merge-duplicates,return=minimal"
    : opts.ignoreDuplicates
      ? "resolution=ignore-duplicates,return=minimal"
      : "return=minimal";
  const key = opts.upsertOn ?? opts.onConflict;
  const on = key ? `?on_conflict=${encodeURIComponent(key)}` : "";
  await call(`${table}${on}`, {
    method: "POST",
    headers: { prefer },
    body: JSON.stringify(rows),
  });
}

/** Insert one row and return it as stored (with its generated id). */
export async function insertReturning<T = Record<string, unknown>>(
  table: string,
  row: Record<string, unknown>,
): Promise<T | null> {
  const rows = await call(table, {
    method: "POST",
    headers: { prefer: "return=representation" },
    body: JSON.stringify(row),
  });
  return Array.isArray(rows) && rows.length ? (rows[0] as T) : null;
}

/** Change the rows matching a PostgREST filter; returns the rows changed. A
 *  filter on the old value makes it a compare-and-swap. */
export async function update<T = Record<string, unknown>>(
  table: string,
  filter: string,
  patch: Record<string, unknown>,
): Promise<T[]> {
  const rows = await call(`${table}?${filter}`, {
    method: "PATCH",
    headers: { prefer: "return=representation" },
    body: JSON.stringify(patch),
  });
  return Array.isArray(rows) ? (rows as T[]) : [];
}

/** Every row of a query, a page at a time (the API caps one response at the
 *  project's max-rows, 1000 by default). */
export async function selectAll<T>(table: string, query: string, page = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; offset < 1_000_000; offset += page) {
    const rows = (await call(`${table}?${query}&limit=${page}&offset=${offset}`)) as T[];
    out.push(...rows);
    if (rows.length < page) break;
  }
  return out;
}

/** Read rows with a PostgREST query string, e.g. "owner=eq.0x…&select=*". */
export function select<T>(table: string, query = "select=*"): Promise<T[]> {
  return call(`${table}?${query}`) as Promise<T[]>;
}

export async function remove(table: string, query: string): Promise<void> {
  await call(`${table}?${query}`, { method: "DELETE", headers: { prefer: "return=minimal" } });
}

/** Count something on today's line of the site figures. Never throws. */
export async function bumpMetric(metric: string, by = 1): Promise<void> {
  if (!dbConfigured()) return;
  try {
    await rpc("bump_metric", { p_metric: metric, p_by: by });
  } catch {
    // Figures are best effort; a request never fails because of them.
  }
}
