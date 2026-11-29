import { create } from "zustand";

// AI configuration for Code with AI, the editor assistant and the App Builder.
//
// One provider and one model: Qwen3.8 27B on the Fortytwo network. Every
// request goes through this deployment's /api/ai server proxy, which holds the
// Fortytwo key (FORTYTWO_API_KEY, server-only). There is deliberately no
// bring-your-own-key mode: Fortytwo's API does not accept calls from a
// browser (it answers the CORS preflight with 405), so a key pasted into the
// page could not be used from it anyway, and keeping the key on the server
// means it never reaches a visitor.
//
// The shapes below (a provider record, a model list) are kept so the chat
// surfaces can show what they are talking to without knowing it is fixed.

export type AiProvider = "fortytwo";

export interface AiModel {
  id: string;
  label: string;
  vendor: string;
  note?: string;
}

export interface ProviderPreset {
  id: AiProvider;
  label: string;
  /** Wire format of the stream the proxy returns. */
  kind: "openai";
  /** Where the browser sends requests: always this app's own proxy. */
  endpoint: string;
  models: AiModel[];
  blurb?: string;
}

/** The model every AI surface uses. The server can override it with
 *  FORTYTWO_MODEL; this is what the UI shows by default. */
export const FORTYTWO_QWEN: AiModel = {
  id: "qwen/qwen3.8-27b",
  label: "Qwen3.8 27B",
  vendor: "Qwen",
  note: "on the Fortytwo network",
};

export const AI_PROVIDERS: Record<AiProvider, ProviderPreset> = {
  fortytwo: {
    id: "fortytwo",
    label: "Fortytwo",
    kind: "openai",
    endpoint: "/api/ai",
    models: [FORTYTWO_QWEN],
    blurb: "Qwen3.8 27B on the Fortytwo network, through this deployment's server.",
  },
};

export const AI_PROVIDER_LIST = Object.values(AI_PROVIDERS);

/** Model ids for a preset, in declaration order. */
export function modelIds(p: ProviderPreset): string[] {
  return p.models.map((x) => x.id);
}

/** Preset models grouped by vendor, preserving declaration order. */
export function modelsByVendor(p: ProviderPreset): Array<{ vendor: string; models: AiModel[] }> {
  const groups: Array<{ vendor: string; models: AiModel[] }> = [];
  for (const model of p.models) {
    const last = groups[groups.length - 1];
    if (last && last.vendor === model.vendor) last.models.push(model);
    else groups.push({ vendor: model.vendor, models: [model] });
  }
  return groups;
}

export function resolveEndpoint(s: AiSettings = getAiSettings()): {
  endpoint: string;
  kind: "openai";
} {
  const preset = AI_PROVIDERS[s.provider];
  return { endpoint: preset.endpoint, kind: preset.kind };
}

export interface AiSettings {
  provider: AiProvider;
  model: string;
  /** Always true: requests go through the server proxy. */
  proxy: true;
}

const SETTINGS: AiSettings = {
  provider: "fortytwo",
  model: FORTYTWO_QWEN.id,
  proxy: true,
};

// Settings saved by earlier versions (OpenRouter, OpenAI, Claude and
// FreeModel choices, and any API keys pasted for them) are no longer used.
// They are removed from this browser so a key does not linger in storage.
function forgetOldSettings() {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem("devstation-ai-settings-v2");
    localStorage.removeItem("devstation-ai-settings-v1");
  } catch {
    /* storage unavailable */
  }
}
forgetOldSettings();

export const useAiSettings = create<AiSettings>(() => ({ ...SETTINGS }));

// Non-reactive snapshot for the chat client (not a React component).
export function getAiSettings(): AiSettings {
  return useAiSettings.getState();
}

/** The proxy decides whether AI is available; the browser always asks it.
 *  A deployment without FORTYTWO_API_KEY answers 501 with a clear message. */
export function isAiConfigured(): boolean {
  return true;
}
