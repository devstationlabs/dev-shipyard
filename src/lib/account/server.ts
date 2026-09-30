import { createServerClient, parseCookieHeader, serializeCookieHeader } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

type PendingCookie = { name: string; value: string; options: Parameters<typeof serializeCookieHeader>[2] };

/** One client per request. Refreshed Auth cookies travel on the same response. */
export function requestAccount(request: Request) {
  const url = process.env.SUPABASE_URL || import.meta.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  const bearer = request.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9._-]+)$/)?.[1];
  if (bearer) {
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { authorization: `Bearer ${bearer}` } },
    });
    return {
      client,
      async user() {
        const { data, error } = await client.auth.getUser(bearer);
        return error ? null : data.user;
      },
      response(response: Response) { return response; },
    };
  }
  const pending: PendingCookie[] = [];
  const cacheHeaders: Record<string, string> = {};
  const client = createServerClient(url, key, {
    cookies: {
      getAll: () => parseCookieHeader(request.headers.get("cookie") || ""),
      setAll: (cookies, headers) => {
        pending.push(...cookies);
        Object.assign(cacheHeaders, headers);
      },
    },
  });
  return {
    client,
    async user() {
      const { data, error } = await client.auth.getUser();
      return error ? null : data.user;
    },
    response(response: Response) {
      for (const cookie of pending) response.headers.append("set-cookie", serializeCookieHeader(cookie.name, cookie.value, cookie.options));
      for (const [name, value] of Object.entries(cacheHeaders)) response.headers.set(name, value);
      if (pending.length) response.headers.set("cache-control", "private, no-store");
      return response;
    },
  };
}

/** Only server route modules import this. Access checks precede service-role queries. */
export function trustedDatabase() {
  const url = process.env.SUPABASE_URL || import.meta.env.VITE_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && secret ? createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
}
