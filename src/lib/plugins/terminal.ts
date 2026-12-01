// Plugin commands in the editor terminal: `<plugin> <command> [args…]`, and
// `plugins` to list them. Pure: what to do, not how.

import type { PluginEntry } from "./store";

export type PluginRoute =
  | { kind: "list" }
  | { kind: "help"; entry: PluginEntry }
  | { kind: "disabled"; entry: PluginEntry }
  | { kind: "unknown"; entry: PluginEntry; command: string }
  | { kind: "run"; entry: PluginEntry; command: string; args: string[] };

export function routePluginCommand(
  entries: PluginEntry[],
  name: string,
  args: string[],
): PluginRoute | null {
  if (name === "plugins" || name === "plugin") return { kind: "list" };
  const entry = entries.find((e) => e.manifest.id === name);
  if (!entry || !entry.manifest.commands?.length) return null;
  if (!entry.enabled) return { kind: "disabled", entry };
  const [command, ...rest] = args;
  if (!command || command === "help") return { kind: "help", entry };
  if (!entry.manifest.commands.some((c) => c.name === command)) {
    return { kind: "unknown", entry, command };
  }
  return { kind: "run", entry, command, args: rest };
}

/** Lines for `plugins`. */
export function pluginListLines(entries: PluginEntry[]): string[] {
  const lines: string[] = [];
  for (const e of entries) {
    const state = e.enabled ? "" : " (off)";
    const who = e.official ? "official" : `by ${e.manifest.publisher}, unreviewed`;
    lines.push(`${e.manifest.id.padEnd(10)} ${e.manifest.name}${state}: ${who}`);
    if (e.enabled) {
      for (const c of e.manifest.commands ?? []) lines.push(`  ${c.usage.padEnd(36)}${c.about}`);
    }
  }
  if (lines.length === 0) lines.push("No plugins.");
  lines.push("Manage plugins at /launchkit/plugins.");
  return lines;
}
