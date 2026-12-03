import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Puzzle, Settings2, ShieldAlert, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PluginEntry } from "@/lib/plugins/store";
import { brandOf } from "@/lib/plugins/official/brand";
import { PluginFrame, type CommandRunner, type PluginHost } from "./PluginFrame";
import { PluginMonogram } from "./PluginMonogram";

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
  const current = withPanel.find((p) => p.manifest.id === active);

  // Open on the first plugin when nothing is chosen.
  useEffect(() => {
    if (open && !active && withPanel[0]) setActive(withPanel[0].manifest.id);
  }, [open, active, withPanel, setActive]);

  return (
    <aside
      style={{ width }}
      className={cn(
        "shrink-0 flex-col border-l border-border bg-background",
        open ? "flex" : "hidden",
      )}
      aria-label="Plugins"
    >
      {/* Title bar: the open plugin, and the others as tabs. */}
      <div className="flex items-center gap-2 border-b border-border bg-surface px-2.5 py-2">
        {current ? (
          <PluginMonogram manifest={current.manifest} size={24} />
        ) : (
          <span className="flex h-6 w-6 items-center justify-center rounded-[7px] bg-surface-2">
            <Puzzle className="h-3.5 w-3.5 text-meta" />
          </span>
        )}
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none]">
          {withPanel.map((p) => {
            const on = active === p.manifest.id;
            const { from, to } = brandOf(p.manifest.id);
            return (
              <button
                key={p.manifest.id}
                onClick={() => setActive(p.manifest.id)}
                title={p.manifest.description}
                aria-pressed={on}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[12.5px] font-medium transition-colors",
                  on
                    ? "bg-surface-2 text-foreground ring-1 ring-border"
                    : "text-muted-foreground hover:bg-surface-2/60 hover:text-foreground",
                )}
              >
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full"
                  style={{ background: `linear-gradient(135deg, ${from}, ${to})` }}
                />
                {p.manifest.name}
              </button>
            );
          })}
        </div>
        <Link
          aria-label="Manage plugins"
          to="/launchkit/plugins"
          className="rounded-[8px] p-1.5 text-meta transition-colors hover:bg-surface-2 hover:text-foreground"
          title="Manage plugins"
        >
          <Settings2 className="h-3.5 w-3.5" />
        </Link>
        <button
          onClick={() => dock.setOpen(false)}
          className="rounded-[8px] p-1.5 text-meta transition-colors hover:bg-surface-2 hover:text-foreground"
          aria-label="Close plugins"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {withPanel.length === 0 && (
        <div className="m-4 rounded-[14px] border border-dashed border-border p-5 text-center">
          <Puzzle className="mx-auto h-5 w-5 text-meta" />
          <p className="mt-2 text-sm text-foreground">No plugin is on</p>
          <Link
            to="/launchkit/plugins"
            className="mt-1 inline-block text-xs text-primary hover:underline"
          >
            Turn on a plugin
          </Link>
        </div>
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
        <p className="flex items-center gap-1.5 border-t border-border bg-warning/5 px-3 py-1.5 text-[11.5px] text-warning">
          <ShieldAlert className="h-3 w-3" /> Unreviewed plugin · sandboxed
        </p>
      )}
    </aside>
  );
}
