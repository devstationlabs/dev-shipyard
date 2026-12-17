import { AnthropicProvider } from "./anthropic";
import { EngineProvider } from "./engine";
import { FORTYTWO_BASE, OpenRouterProvider } from "./openrouter";
import type { ModelProvider } from "./types";
import type { Resolved } from "./settings";
import { AGENT_MODELS, AUTO_MODEL, DEFAULT_MODEL, findModel } from "../../coding-agent/models";

export * from "./types";
export { AnthropicProvider } from "./anthropic";
export { OpenRouterProvider } from "./openrouter";
export { ProxyProvider, fundDeployer, heartbeat, type ProxyTarget } from "./proxy";
export {
  ENGINE_BINARY,
  ENGINE_INSTALL,
  ENGINE_LABEL,
  ENGINE_SIGN_IN,
  EngineProvider,
  isEngineProvider,
} from "./engine";
export { MockProvider, type MockTurn } from "./mock";
export * from "./settings";

/**
 * Pick a provider from the environment.
 *
 * Anthropic when there is a key for it, OpenRouter otherwise. Preferring
 * Anthropic is not a judgement about quality: it is the one whose client gives
 * prompt caching and native tool-calling, and on a long agent run caching is
 * the single largest cost lever available.
 *
 * Returns null rather than throwing when neither key is set, so a caller can
 * say "no model is configured" in its own words instead of catching.
 */
export function providerFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  model?: string,
): ModelProvider | null {
  if (env.ANTHROPIC_API_KEY) return new AnthropicProvider({ apiKey: env.ANTHROPIC_API_KEY, model });
  const openRouter = env.OPENROUTER_API_KEY || env.AI_API_KEY;
  if (openRouter) return new OpenRouterProvider(openRouter, model);
  return null;
}

/**
 * The provider for a model picked in the Coding Agent (lib/coding-agent/models.ts).
 *
 * A model with a native Anthropic name runs on the Anthropic key when there is
 * one; one of Fortytwo's needs a Fortytwo key; anything else needs OpenRouter.
 * "Auto" (or no choice) is the operator's built-in model (autoModel): Qwen on
 * Fortytwo, or Claude when the operator chose Anthropic (AI_PROVIDER, or an
 * Anthropic key and no Fortytwo key), the same choice as the console's AI.
 * It never falls through to OpenRouter, which bills differently. A model this
 * runner has no key for is an answer, not a silent swap to another model: the
 * person picked it.
 */
export function providerForModel(
  modelId: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): { provider: ModelProvider } | { problem: string } {
  if (!modelId || modelId === AUTO_MODEL) {
    return providerForModel(autoModel(env), env);
  }
  const model = findModel(modelId);
  if (!model) return { problem: `${modelId} is not one of the models on offer.` };
  if (model.fortytwo) {
    if (!env.FORTYTWO_API_KEY) {
      return {
        problem: `${model.label} is not available right now: DevStation's Fortytwo key is not set. Ask the operator to add FORTYTWO_API_KEY.`,
      };
    }
    return {
      provider: new OpenRouterProvider(env.FORTYTWO_API_KEY, model.fortytwo, {
        name: "fortytwo",
        // Overridable for tests against a stand-in server.
        baseUrl: env.FORTYTWO_BASE_URL || FORTYTWO_BASE,
      }),
    };
  }
  if (model.anthropic && env.ANTHROPIC_API_KEY) {
    return {
      provider: new AnthropicProvider({ apiKey: env.ANTHROPIC_API_KEY, model: model.anthropic }),
    };
  }
  const openRouter = env.OPENROUTER_API_KEY || env.AI_API_KEY;
  if (openRouter && model.openrouter) {
    return {
      provider: new OpenRouterProvider(openRouter, model.openrouter, {
        // Overridable for tests against a stand-in server.
        ...(env.OPENROUTER_BASE_URL ? { baseUrl: env.OPENROUTER_BASE_URL } : {}),
      }),
    };
  }
  return {
    problem: `${model.label} is not available right now: it needs ${
      model.anthropic ? "an Anthropic or an OpenRouter key" : "an OpenRouter key"
    } on DevStation. Switch to Qwen, which is free, or ask the operator to add one.`,
  };
}

/** The model "Auto" runs on: Claude Opus 5.5 when the operator chose
 *  Anthropic for the built-in AI (lib/ai-provider.server.ts uses the same
 *  rule), otherwise Qwen on Fortytwo. */
export function autoModel(env: NodeJS.ProcessEnv = process.env): string {
  const chosen = (env.AI_PROVIDER ?? "").trim().toLowerCase();
  const claude =
    chosen === "anthropic" ||
    (chosen !== "fortytwo" &&
      !(env.FORTYTWO_API_KEY ?? "").trim() &&
      !!(env.ANTHROPIC_API_KEY ?? "").trim());
  return claude ? "opus-5.5" : DEFAULT_MODEL;
}

/** What the picker should offer on this deployment: the model Auto runs,
 *  and every model with no key behind it (choosing one would only fail at
 *  send). Read from the environment only; nothing is called. */
export function modelAvailability(env: NodeJS.ProcessEnv = process.env): {
  auto: string;
  unavailable: string[];
} {
  return {
    auto: autoModel(env),
    unavailable: AGENT_MODELS.filter((m) => "problem" in providerForModel(m.id, env)).map(
      (m) => m.id,
    ),
  };
}

/** Which provider would be chosen, without constructing one. For diagnostics
 *  and for telling a user why nothing is running. */
export function configuredProviderName(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.ANTHROPIC_API_KEY) return "anthropic";
  if (env.OPENROUTER_API_KEY || env.AI_API_KEY) return "openrouter";
  return null;
}

/**
 * Build the provider that resolveSettings chose.
 *
 * Kept apart from providerFromEnv on purpose. The runner and the benchmark use
 * the environment-only path and must keep behaving exactly as they did; only
 * the CLI reads files, because only a person at a terminal wants a settings
 * file and a login command.
 */
export function providerFromSettings(resolved: Resolved): ModelProvider | null {
  if (resolved.problem || !resolved.provider) return null;
  const model = resolved.model ?? undefined;
  const baseUrl = resolved.baseUrl ?? undefined;
  switch (resolved.provider) {
    case "anthropic":
      return new AnthropicProvider({ apiKey: resolved.apiKey ?? undefined, model, baseUrl });
    case "openrouter":
      return new OpenRouterProvider(resolved.apiKey ?? "", model, { name: "openrouter", baseUrl });
    case "openai":
      return new OpenRouterProvider(resolved.apiKey ?? "", model, {
        name: "openai",
        baseUrl: baseUrl ?? "https://api.openai.com/v1",
      });
    // Claude Code or Codex, signed in with the person's own subscription.
    case "claude-code":
    case "codex":
      return new EngineProvider(resolved.provider, model);
  }
}
