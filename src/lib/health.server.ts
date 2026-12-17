import { runnerIsolation } from "@/lib/coding-agent/runner-health.server";
import { sandboxHostEnabled } from "@/lib/orchestrator/sandbox.server";
import { oauthConfigured } from "@/lib/db/oauth.server";
import { probeDb } from "@/lib/db/admin.server";
import { isConfigured, serverConfig } from "@/lib/ai-provider.server";

// What /api/health reports: whether this deployment has what the Coding Agent
// needs in production, without saying what any value is. Each check names its
// fix.
//
// "required" checks fail the endpoint (503) so a monitor or a deploy gate can
// stop on them; the rest are reported so an operator sees a weaker setup
// before it costs them.

export interface HealthCheck {
  name: string;
  ok: boolean;
  required: boolean;
  detail: string;
}

export interface Health {
  ok: boolean;
  checks: HealthCheck[];
}

export async function readiness(
  env: NodeJS.ProcessEnv = process.env,
  fetcher: typeof fetch = fetch,
): Promise<Health> {
  const production = env.NODE_ENV === "production";
  const checks: HealthCheck[] = [];
  const has = (k: string) => Boolean(env[k] && env[k]!.trim());

  // Signs sessions (and, without CONNECTOR_KEY, protects stored accounts).
  // RUNNER_TOKEN is the accepted fallback for both.
  const sessionKey = has("SESSION_SECRET") || has("RUNNER_TOKEN");
  checks.push({
    name: "session_secret",
    ok: sessionKey,
    required: production,
    detail: has("SESSION_SECRET")
      ? "set"
      : sessionKey
        ? "RUNNER_TOKEN is used: set SESSION_SECRET so the two can rotate separately."
        : "SESSION_SECRET is not set: sessions use a per-process key and break across instances.",
  });

  const ai = serverConfig(env);
  checks.push({
    name: "model",
    ok: isConfigured(ai),
    required: production,
    detail: isConfigured(ai)
      ? ai.provider === "anthropic"
        ? `Anthropic (${ai.model}) configured for the built-in AI`
        : "Fortytwo (Qwen, the default model) configured"
      : "Neither FORTYTWO_API_KEY nor ANTHROPIC_API_KEY is set: the built-in AI cannot answer.",
  });

  const premium = has("ANTHROPIC_API_KEY") || has("OPENROUTER_API_KEY");
  checks.push({
    name: "premium_models",
    ok: premium,
    required: false,
    detail: premium
      ? "configured"
      : "No ANTHROPIC_API_KEY or OPENROUTER_API_KEY: premium models are unavailable.",
  });

  // Set is not enough: a wrong key (the JWT signing secret is an easy
  // mistake) left every database call failing while this said "configured".
  const db = await probeDb(env, fetcher);
  checks.push({
    name: "database",
    ok: db.ok,
    required: production,
    detail: db.ok
      ? db.detail
      : `${db.detail} Until then plans, credit, connected accounts and stats are off.`,
  });

  // Sign-in is the DevStation account session (lib/users), sealed with the
  // console's session secret; the agent's own cookie is sealed with it too.
  const signIn = has("SESSION_SECRET");
  checks.push({
    name: "sign_in",
    ok: signIn,
    required: production,
    detail: signIn ? "configured" : "SESSION_SECRET is not set: nobody can sign in.",
  });

  if (sandboxHostEnabled(env)) {
    const sandbox = await probeSandbox(env, fetcher);
    checks.push({
      name: "agent_host",
      ok: sandbox.ok,
      required: production,
      detail: sandbox.detail,
    });
  } else {
    const runnerConfigured = has("RUNNER_URL") && has("RUNNER_TOKEN");
    const isolation = runnerConfigured
      ? await runnerIsolation(env.RUNNER_URL!.replace(/\/+$/, ""), env.RUNNER_TOKEN!).catch(() => ({
          ok: false,
          why: "The runner could not be reached.",
        }))
      : { ok: false, why: "AGENT_HOST=runner but RUNNER_URL / RUNNER_TOKEN are not set." };
    checks.push({
      name: "agent_host",
      ok: isolation.ok,
      required: true,
      detail: isolation.ok ? "runner reachable, agent runs isolated" : isolation.why,
    });
  }

  const limits = has("UPSTASH_REDIS_REST_URL") && has("UPSTASH_REDIS_REST_TOKEN");
  checks.push({
    name: "shared_rate_limits",
    ok: limits,
    required: false,
    detail: limits
      ? "Upstash"
      : "Rate limits are per instance: set UPSTASH_REDIS_REST_URL and _TOKEN.",
  });

  const connectors = Object.entries(oauthConfigured(env));
  const on = connectors.filter(([, ok]) => ok).map(([id]) => id);
  checks.push({
    name: "connectors",
    ok: on.length === connectors.length,
    required: false,
    detail: on.length
      ? `OAuth apps set for: ${on.join(", ")}`
      : "No OAuth apps set: Connected accounts show as coming soon.",
  });

  checks.push({
    name: "sandbox_cleanup",
    ok: has("CRON_SECRET"),
    required: false,
    detail: has("CRON_SECRET")
      ? "daily clean-up of abandoned sandboxes is on"
      : "CRON_SECRET is not set: abandoned sandboxes are never deleted.",
  });

  const payments = [
    has("STRIPE_SECRET_KEY") && has("STRIPE_WEBHOOK_SECRET") ? "Stripe" : null,
    has("PAYSTACK_SECRET_KEY") ? "Paystack" : null,
  ].filter(Boolean);
  checks.push({
    name: "payments",
    ok: payments.length > 0,
    required: false,
    detail: payments.length
      ? `taking payments through ${payments.join(" and ")}`
      : "no gateway set (STRIPE_SECRET_KEY + STRIPE_WEBHOOK_SECRET, or PAYSTACK_SECRET_KEY): credit cannot be bought.",
  });

  checks.push({
    name: "hosting",
    ok: has("VERCEL_API_TOKEN") && has("VERCEL_PROJECT_ID"),
    required: false,
    detail:
      has("VERCEL_API_TOKEN") && has("VERCEL_PROJECT_ID")
        ? "published apps get their subdomain and custom domains automatically"
        : "VERCEL_API_TOKEN or VERCEL_PROJECT_ID is not set: sites publish, but their subdomains and custom domains are not added to the project.",
  });

  return { ok: checks.every((c) => c.ok || !c.required), checks };
}

/** Whether this server can reach Vercel Sandbox. On Vercel itself (OIDC) the
 *  platform provides access; with a token, one cheap request checks that the
 *  token, team and project belong together, so an expired or mistyped token
 *  shows here instead of in the first agent turn. */
export async function probeSandbox(
  env: NodeJS.ProcessEnv,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: boolean; detail: string }> {
  const v = (k: string) => String(env[k] ?? "").trim();
  if (v("VERCEL_OIDC_TOKEN") || env.VERCEL === "1") return { ok: true, detail: "Vercel Sandbox" };
  const [token, team, project, names] = v("SANDBOX_VERCEL_TOKEN")
    ? [
        v("SANDBOX_VERCEL_TOKEN"),
        v("SANDBOX_VERCEL_TEAM_ID"),
        v("SANDBOX_VERCEL_PROJECT_ID"),
        "SANDBOX_VERCEL_*",
      ]
    : [v("VERCEL_TOKEN"), v("VERCEL_TEAM_ID"), v("VERCEL_PROJECT_ID"), "VERCEL_*"];
  if (!token || !team || !project) {
    return {
      ok: false,
      detail:
        "No access to Vercel Sandbox: set SANDBOX_VERCEL_TOKEN, SANDBOX_VERCEL_TEAM_ID and SANDBOX_VERCEL_PROJECT_ID.",
    };
  }
  try {
    const res = await fetcher(
      `https://api.vercel.com/v9/projects/${encodeURIComponent(project)}?teamId=${encodeURIComponent(team)}`,
      { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(4_000) },
    );
    if (res.ok) return { ok: true, detail: "Vercel Sandbox (token checked)" };
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        detail: `Vercel rejected the ${names} token (${res.status}): it is wrong, expired, or not a member of that team. Agent turns cannot start.`,
      };
    }
    if (res.status === 404) {
      return {
        ok: false,
        detail: `Vercel has no such project in that team: check the ${names} team and project IDs. Agent turns cannot start.`,
      };
    }
    return { ok: false, detail: `Vercel answered ${res.status} when checking sandbox access.` };
  } catch {
    return { ok: false, detail: "Vercel could not be reached to check sandbox access." };
  }
}
