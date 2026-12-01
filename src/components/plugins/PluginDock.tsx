import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Puzzle, Settings2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PluginEntry } from "@/lib/plugins/store";
import { PluginFrame, type CommandRunner, type PluginHost } from "./PluginFrame";

// Plugins beside the editor, Remix-style: a strip of enabled plugins and the
// open one's panel. A panel stays mounted once opened (hidden when another is
// shown or the dock is closed), so it keeps its state and can answer terminal
// commands; a plugin whose command is run before it was opened is mounted
// hidden for it.

export interface PluginDockState {
  open: boolean;
  setOpen: (open: boolean | ((o: boolean) => boolean)) => void;
  active: string | null;
  setActive: (id: string | null) => void;
  mounted: string[];
  /** The plugin's command runner, mounting its panel if needed. */
  runner: (id: string) => Promise<CommandRunner>;
  onRunner: (id: string, runner: CommandRunner | null) => void;
}

const READY_TIMEOUT = 20_000;

export function usePluginDock(): PluginDockState {
  const [open, setOpen] = useState(false);
  const [active, setActiveState] = useState<string | null>(null);
  const [mounted, setMounted] = useState<string[]>([]);
  const runners = useRef(new Map<string, CommandRunner>());
  const waiting = useRef(new Map<string, Array<(r: CommandRunner) => void>>());

  const mount = useCallback(
    (id: string) => setMounted((m) => (m.includes(id) ? m : [...m, id])),
    [],
  );

  const setActive = useCallback(
    (id: string | null) => {
      setActiveState(id);
      if (id) mount(id);
    },
    [mount],
  );

  const onRunner = useCallback((id: string, runner: CommandRunner | null) => {
    if (!runner) {
      runners.current.delete(id);
      return;
    }
    runners.current.set(id, runner);
    for (const resolve of waiting.current.get(id) ?? []) resolve(runner);
    waiting.current.delete(id);
  }, []);

  const runner = useCallback(
    (id: string) => {
      const ready = runners.current.get(id);
      if (ready) return Promise.resolve(ready);
      mount(id);
      return new Promise<CommandRunner>((resolve, reject) => {
        const timer = window.setTimeout(
          () => reject(new Error("The plugin's panel did not load.")),
          READY_TIMEOUT,
        );
        const list = waiting.current.get(id) ?? [];
        list.push((r) => {
          window.clearTimeout(timer);
          resolve(r);
        });
        waiting.current.set(id, list);
      });
    },
    [mount],
  );

  return { open, setOpen, active, setActive, mounted, runner, onRunner };
}

export function PluginDock({
  dock,
  plugins,
  host,
  width = 380,
}: {
  dock: PluginDockState;
  /** Enabled plugins. */
  plugins: PluginEntry[];
  host: PluginHost;
  width?: number;
}) {
  const withPanel = plugins.filter((p) => p.manifest.panel);
  const { active, setActive, open } = dock;

  // Open on the first plugin when nothing is chosen.
  useEffect(() => {
    if (open && !active && withPanel[0]) setActive(withPanel[0].manifest.id);
  }, [open, active, withPanel, setActive]);

  return (
    <aside
      style={{ width }}
      className={cn(
        "shrink-0 flex-col border-l border-border bg-[#0d1117]",
        open ? "flex" : "hidden",
      )}
      aria-label="Plugins"
    >
      <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
        <Puzzle className="h-3.5 w-3.5 text-meta" />
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {withPanel.map((p) => (
            <button
              key={p.manifest.id}
              onClick={() => setActive(p.manifest.id)}
              title={p.manifest.description}
              className={cn(
                "shrink-0 rounded px-2 py-0.5 font-mono text-[11px]",
                active === p.manifest.id
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {p.manifest.name}
            </button>
          ))}
        </div>
        <Link
          to="/launchkit/plugins"
          className="rounded p-1 text-meta hover:text-foreground"
          title="Manage plugins"
        >
          <Settings2 className="h-3.5 w-3.5" />
        </Link>
        <button
          onClick={() => dock.setOpen(false)}
          className="rounded p-1 text-meta hover:text-foreground"
          aria-label="Close plugins"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {withPanel.length === 0 && (
        <p className="p-4 font-mono text-xs text-muted-foreground">
          No plugins are on.{" "}
          <Link to="/launchkit/plugins" className="text-primary">
            Manage plugins
          </Link>
        </p>
      )}
      <div className="relative min-h-0 flex-1">
        {withPanel
          .filter((p) => dock.mounted.includes(p.manifest.id))
          .map((p) => (
            <PluginFrame
              // Re-mounted when its manifest or grants change.
              key={`${p.manifest.id}@${p.manifest.version}:${p.granted.join(",")}`}
              entry={p}
              host={host}
              hidden={!open || active !== p.manifest.id}
              onRunner={(r) => dock.onRunner(p.manifest.id, r)}
              className="absolute inset-0 h-full w-full border-0"
            />
          ))}
      </div>
      {active && !plugins.some((p) => p.manifest.id === active && p.official) && (
        <p className="border-t border-border px-2 py-1 font-mono text-[10px] text-warning">
          Unreviewed plugin: it runs sandboxed, and anything it sends shows on the review screen.
        </p>
      )}
    </aside>
  );
}
