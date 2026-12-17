import { ANTHROPIC_DEFAULT_MODEL } from "./ai-anthropic.server";

// Which model provider the built-in AI (/api/ai) uses, from server-only env.
//
//   Fortytwo   Qwen3.8 27B, FORTYTWO_API_KEY (FORTYTWO_MODEL, FORTYTWO_ENDPOINT)
//   Anthropic  Claude, ANTHROPIC_API_KEY (AI_ANTHROPIC_MODEL, AI_ANTHROPIC_EFFORT)
//
// AI_PROVIDER ("fortytwo" or "anthropic") decides when it is set. Otherwise
// Fortytwo is used when its key is set, and Anthropic when only its key is.
// Read per request: some hosts bind env per request.

export type Provider = "fortytwo" | "anthropic";

export interface ServerConfig {
  provider: Provider;
  endpoint: string;
  key: string;
  model: string;
}

type Env = Record<string, string | undefined>;

const FORTYTWO_ENDPOINT = "https://api.fortytwo.network/v1/chat/completions";
const FORTYTWO_MODEL = "qwen/qwen3.8-27b";

const set = (v: string | undefined) => !!(v ?? "").trim();

export function aiProvider(e: Env = process.env): Provider {
  const chosen = (e.AI_PROVIDER ?? "").trim().toLowerCase();
  if (chosen === "anthropic" || chosen === "fortytwo") return chosen;
  return !set(e.FORTYTWO_API_KEY) && set(e.ANTHROPIC_API_KEY) ? "anthropic" : "fortytwo";
}

export function serverConfig(e: Env = process.env): ServerConfig {
  if (aiProvider(e) === "anthropic") {
    return {
      provider: "anthropic",
      endpoint: "https://api.anthropic.com",
      key: (e.ANTHROPIC_API_KEY ?? "").trim(),
      model: (e.AI_ANTHROPIC_MODEL ?? "").trim() || ANTHROPIC_DEFAULT_MODEL,
    };
  }
  return {
    provider: "fortytwo",
    endpoint: e.FORTYTWO_ENDPOINT || FORTYTWO_ENDPOINT,
    key: (e.FORTYTWO_API_KEY ?? "").trim(),
    model: e.FORTYTWO_MODEL || FORTYTWO_MODEL,
  };
}

export function isConfigured(c: ServerConfig): boolean {
  return !!c.endpoint && !!c.key;
}

/** True when the built-in AI can answer on this deployment. */
export function aiConfigured(e: Env = process.env): boolean {
  return isConfigured(serverConfig(e));
}
