// Installed plugins, kept in this browser like the rest of DevStation's state.
//
// Official plugins (reviewed by DevStation, shipped with it) are always
// installed and on by default; switching one off is remembered. Plugins added
// by URL are stored with the manifest as it was when installed and the
// permissions the person granted, which can be fewer than it asked for.

import { useMemo } from "react";
import { create } from "zustand";
import { checkManifest, type Permission, type PluginManifest } from "./manifest";
import { OFFICIAL_PLUGINS } from "./official";
import { pluginAiContext } from "./known";
import { PUBLIC_DOMAIN, ROOT_DOMAIN } from "@/lib/site-hosts";

const STORAGE_KEY = "devstation-plugins-v1";

interface StoredEntry {
  enabled: boolean;
  /** Plugins added by URL only. */
  url?: string;
  manifest?: unknown;
  granted?: Permission[];
  installedAt?: number;
}

export interface PluginEntry {
  manifest: PluginManifest;
  official: boolean;
  enabled: boolean;
  granted: Permission[];
  url?: string;
}

interface PluginState {
  stored: Record<string, StoredEntry>;
  hydrated: boolean;
  hydrate: () => void;
  setEnabled: (id: string, enabled: boolean) => void;
  install: (manifest: PluginManifest, url: string, granted: Permission[]) => string | null;
  remove: (id: string) => void;
}

function save(stored: Record<string, StoredEntry>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    /* storage full or blocked: the change lasts for this visit */
  }
}

export const usePluginStore = create<PluginState>((set, get) => ({
  stored: {},
  hydrated: false,
  hydrate: () => {
    if (get().hydrated || typeof localStorage === "undefined") return;
    let stored: Record<string, StoredEntry> = {};
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
      if (raw && typeof raw === "object" && !Array.isArray(raw)) stored = raw;
    } catch {
      /* unreadable: start clean */
    }
    set({ stored, hydrated: true });
  },
  setEnabled: (id, enabled) => {
    const stored = { ...get().stored, [id]: { ...get().stored[id], enabled } };
    save(stored);
    set({ stored });
  },
  install: (manifest, url, granted) => {
    if (OFFICIAL_PLUGINS.some((p) => p.id === manifest.id)) {
      return `"${manifest.id}" is an official plugin's name; it is already installed.`;
    }
    const stored = {
      ...get().stored,
      [manifest.id]: {
        enabled: true,
        url,
        manifest,
        granted: granted.filter((g) => manifest.permissions.includes(g)),
        installedAt: Date.now(),
      },
    };
    save(stored);
    set({ stored });
    return null;
  },
  remove: (id) => {
    const stored = { ...get().stored };
    delete stored[id];
    save(stored);
    set({ stored });
  },
}));

/** Every plugin, official first, from what is stored. Pure. */
export function pluginEntries(stored: Record<string, StoredEntry>): PluginEntry[] {
  const out: PluginEntry[] = OFFICIAL_PLUGINS.map((manifest) => ({
    manifest,
    official: true,
    enabled: stored[manifest.id]?.enabled ?? true,
    granted: [...manifest.permissions],
  }));
  for (const [id, entry] of Object.entries(stored)) {
    if (OFFICIAL_PLUGINS.some((p) => p.id === id) || !entry.manifest) continue;
    // Checked again on load: storage is editable, and a stored manifest that
    // no longer passes is dropped rather than trusted.
    const checked = checkManifest(entry.manifest);
    if (!checked.ok || checked.manifest.id !== id) continue;
    out.push({
      manifest: checked.manifest,
      official: false,
      enabled: entry.enabled !== false,
      granted: (entry.granted ?? []).filter((g) => checked.manifest.permissions.includes(g)),
      url: entry.url,
    });
  }
  return out;
}

export function usePlugins(): PluginEntry[] {
  const stored = usePluginStore((s) => s.stored);
  // Same entries (and arrays) until storage changes: panels key off them.
  return useMemo(() => pluginEntries(stored), [stored]);
}

/** Fetch and check a manifest from a URL (it must allow CORS, as GitHub
 *  Pages and raw.githubusercontent.com do). */
export async function fetchManifest(
  url: string,
  f: typeof fetch = fetch,
): Promise<{ ok: true; manifest: PluginManifest } | { ok: false; reason: string }> {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return { ok: false, reason: "That is not a URL." };
  }
  if (u.protocol !== "https:") return { ok: false, reason: "The manifest URL must be https://." };
  let res: Response;
  try {
    res = await f(u.toString(), { headers: { accept: "application/json" } });
  } catch {
    return {
      ok: false,
      reason:
        "Could not fetch it. The host must allow cross-origin requests (GitHub Pages and raw.githubusercontent.com do).",
    };
  }
  if (!res.ok) return { ok: false, reason: `The host answered ${res.status}.` };
  const checked = checkManifest(await res.text());
  if (!checked.ok) return checked;
  if (checked.manifest.panel && "url" in checked.manifest.panel) {
    // The panel is framed; a manifest pointing it at DevStation itself would
    // frame DevStation inside DevStation.
    const panelHost = new URL(checked.manifest.panel.url).hostname;
    const own = [PUBLIC_DOMAIN, ROOT_DOMAIN].filter(Boolean);
    if (own.some((d) => panelHost === d || panelHost.endsWith(`.${d}`))) {
      return { ok: false, reason: "A plugin's panel cannot be a DevStation page." };
    }
  }
  return checked;
}

/** The enabled plugins' context for DevStation's AI, appended to a system
 *  prompt ("" when there is none). Optionally only plugins on one chain. */
export function withPluginContext(system: string, chainId?: number): string {
  const store = usePluginStore.getState();
  store.hydrate();
  const ctx = pluginAiContext(pluginEntries(usePluginStore.getState().stored), chainId);
  return ctx ? `${system}\n\n${ctx}` : system;
}
