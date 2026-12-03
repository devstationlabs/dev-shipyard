import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { z } from "zod";
import { toast } from "sonner";
import {
  ArrowRight,
  Code2,
  Columns2,
  Droplets,
  ExternalLink,
  FilePlus,
  FileCode2,
  Link2,
  Loader2,
  Lock,
  Menu,
  Network,
  Power,
  Puzzle,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  SquareTerminal,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { ClientOnly } from "@/components/shared/ClientOnly";
import { PluginFrame } from "@/components/plugins/PluginFrame";
import { PluginMonogram } from "@/components/plugins/PluginMonogram";
import { cn } from "@/lib/utils";
import { PERMISSIONS, type Permission, type PluginManifest } from "@/lib/plugins/manifest";
import { fetchManifest, usePluginStore, usePlugins, type PluginEntry } from "@/lib/plugins/store";
import { useWorkspaceStore } from "@/lib/workspace-store";
import { LISTED_PLUGINS } from "@/lib/plugins/listed";
import { DialogPanel } from "@/components/shared/Dialog";

// Plugins: QIE's tools inside DevStation. The official ones come installed;
// partners publish a manifest and anyone can add it by URL (or by an
// "Add to DevStation" link: /launchkit/plugins?install=<manifest URL>).
//
// Two panes: the list of plugins on the left (a slim rail when collapsed, a
// sheet on phones) and the selected plugin's own panel on the right, inline
// in the page. ?p=<id> is the selection; ?p=manage shows installing, enabling
// and building plugins instead.

const MANAGE = "manage";

export const Route = createFileRoute("/launchkit/plugins")({
  validateSearch: z.object({
    install: z.string().max(500).optional(),
    p: z
      .string()
      .regex(/^[a-z0-9-]{1,40}$/)
      .optional()
      .catch(undefined),
  }),
  head: () => ({ meta: [{ title: "QIE Apps: DevStation" }] }),
  component: () => (
    <ClientOnly fallback={null}>
      <PluginsPage />
    </ClientOnly>
  ),
});

const NETWORK: Record<number, string> = { 1983: "QIE Testnet", 1990: "QIE Mainnet" };

/** What each permission looks like: an icon and a word. */
const PERMISSION_UI: Record<Permission, { icon: typeof Wallet; label: string }> = {
  wallet: { icon: Wallet, label: "Wallet" },
  editor: { icon: FileCode2, label: "Editor" },
  terminal: { icon: SquareTerminal, label: "Terminal" },
  faucet: { icon: Droplets, label: "Faucet" },
};
const READS = "Reads QIE contracts and balances";

/** The list collapsed to a rail, remembered in this browser. */
const COLLAPSED_KEY = "devstation-plugins-list-collapsed";
function loadCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function PluginsPage() {
  const { install, p } = Route.useSearch();
  const navigate = useNavigate();
  const hydrate = usePluginStore((s) => s.hydrate);
  useEffect(() => hydrate(), [hydrate]);
  const plugins = usePlugins();
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Which of the two the list button drives, for its aria-expanded: the rail
  // on wide screens, the sheet on phones.
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const q = window.matchMedia("(min-width: 768px)");
    const sync = () => setWide(q.matches);
    sync();
    q.addEventListener("change", sync);
    return () => q.removeEventListener("change", sync);
  }, []);

  const official = plugins.filter((x) => x.official);
  const added = plugins.filter((x) => !x.official);
  const firstEnabled = plugins.find((x) => x.enabled && x.manifest.panel)?.manifest.id;
  // An install link opens Manage, where its review screen is.
  const selected = p ?? (install ? MANAGE : (firstEnabled ?? MANAGE));
  const entry = plugins.find((x) => x.manifest.id === selected) ?? null;
  const view = selected === MANAGE || !entry ? MANAGE : selected;

  // The address always names what is shown, the default included.
  const hydrated = usePluginStore((s) => s.hydrated);
  useEffect(() => {
    if (hydrated && !p && !install) {
      void navigate({ to: "/launchkit/plugins", search: { p: selected }, replace: true });
    }
  }, [hydrated, p, install, selected, navigate]);

  const select = (id: string) => {
    setSheetOpen(false);
    void navigate({ to: "/launchkit/plugins", search: { p: id }, replace: true });
  };
  const toggleList = () => {
    // One button: the rail on wide screens, the sheet on phones.
    if (window.matchMedia("(min-width: 768px)").matches) {
      setCollapsed((c) => {
        try {
          localStorage.setItem(COLLAPSED_KEY, c ? "0" : "1");
        } catch {
          /* storage blocked: lasts for this visit */
        }
        return !c;
      });
    } else setSheetOpen((o) => !o);
  };

  const list = (rail: boolean) => (
    <PluginList official={official} added={added} selected={view} rail={rail} onSelect={select} />
  );

  return (
    <div className="flex h-[calc(100dvh-49px)] min-h-[480px] md:h-dvh">
      {/* Left: the list, or a slim rail. */}
      <aside
        id="qie-apps-list"
        aria-label="QIE Apps"
        className={cn(
          "hidden shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200 motion-reduce:transition-none md:flex",
          collapsed ? "w-[84px]" : "w-64",
        )}
      >
        {list(collapsed)}
      </aside>

      {/* Phones: the same list as a sheet. */}
      {sheetOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-black/50 animate-in fade-in duration-200 motion-reduce:animate-none"
            onClick={() => setSheetOpen(false)}
          />
          <DialogPanel
            as="aside"
            id="qie-apps-sheet"
            onClose={() => setSheetOpen(false)}
            label="QIE Apps"
            className="absolute inset-y-0 left-0 flex w-[82%] max-w-[300px] flex-col border-r border-border bg-surface shadow-2xl animate-in slide-in-from-left duration-200 motion-reduce:animate-none"
          >
            <div className="flex h-12 items-center justify-between border-b border-border px-3">
              <span className="text-sm font-semibold text-foreground">QIE Apps</span>
              <button
                onClick={() => setSheetOpen(false)}
                aria-label="Close the list"
                className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-muted-foreground hover:bg-surface-2 hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {list(false)}
          </DialogPanel>
        </div>
      )}

      {/* Right: the selected plugin, inline. */}
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border bg-surface px-2.5">
          <button
            onClick={toggleList}
            aria-label="Show or hide the QIE Apps list"
            aria-expanded={wide ? !collapsed : sheetOpen}
            aria-controls={wide ? "qie-apps-list" : "qie-apps-sheet"}
            title="QIE Apps list"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
          >
            <Menu className="h-4 w-4" />
          </button>
          {view === MANAGE || !entry ? (
            <h1 className="truncate text-sm font-semibold text-foreground">Manage plugins</h1>
          ) : (
            <PluginBar entry={entry} />
          )}
        </div>
        <div className="relative min-h-0 flex-1">
          {view === MANAGE || !entry ? (
            <ManageView
              plugins={plugins}
              install={install}
              onInstalled={() =>
                void navigate({ to: "/launchkit/plugins", search: { p: MANAGE }, replace: true })
              }
            />
          ) : !entry.enabled ? (
            <TurnedOff entry={entry} />
          ) : entry.manifest.panel ? (
            <PluginFrame
              // A fresh frame per plugin, and when its manifest or grants change.
              key={`${entry.manifest.id}@${entry.manifest.version}:${entry.granted.join(",")}`}
              entry={entry}
              host={{}}
            />
          ) : (
            <NoPanel entry={entry} />
          )}
        </div>
        {view !== MANAGE && entry && !entry.official && entry.enabled && (
          <p className="flex items-center gap-1.5 border-t border-border bg-warning/5 px-4 py-2 text-xs text-warning">
            <ShieldAlert className="h-3.5 w-3.5" /> Unreviewed plugin · sandboxed: it cannot read
            your files, keys or pages.
          </p>
        )}
      </section>
    </div>
  );
}

function PluginList({
  official,
  added,
  selected,
  rail,
  onSelect,
}: {
  official: PluginEntry[];
  added: PluginEntry[];
  selected: string;
  rail: boolean;
  onSelect: (id: string) => void;
}) {
  const group = (title: string, items: PluginEntry[]) =>
    items.length > 0 && (
      <div className="space-y-0.5">
        {rail ? (
          <div className="mx-auto my-2 h-px w-6 bg-border" aria-hidden="true" />
        ) : (
          <p className="px-2.5 pb-1 pt-3 text-[11.5px] font-semibold uppercase tracking-wider text-meta">
            {title}
          </p>
        )}
        {items.map((x) => (
          <ListItem
            key={x.manifest.id}
            entry={x}
            rail={rail}
            active={selected === x.manifest.id}
            onSelect={() => onSelect(x.manifest.id)}
          />
        ))}
      </div>
    );
  return (
    <nav className="flex min-h-0 flex-1 flex-col">
      <div className={cn("min-h-0 flex-1 overflow-y-auto", rail ? "px-2 py-1" : "px-2 py-1")}>
        {group("Official", official)}
        {group("Added by you", added)}
      </div>
      <div className="border-t border-border p-2">
        <button
          onClick={() => onSelect(MANAGE)}
          aria-current={selected === MANAGE ? "page" : undefined}
          title="Manage: add, turn on or off, build"
          className={cn(
            "flex w-full items-center rounded-[10px] text-sm transition-colors",
            rail ? "flex-col justify-center gap-1 py-2" : "h-10 gap-2.5 px-2.5",
            selected === MANAGE
              ? "bg-primary/10 font-medium text-primary"
              : "text-muted-foreground hover:bg-surface-2 hover:text-foreground",
          )}
        >
          <Settings2 className="h-4 w-4 shrink-0" />
          <span className={rail ? "text-[11px] leading-tight" : undefined}>Manage</span>
        </button>
      </div>
    </nav>
  );
}

function ListItem({
  entry,
  rail,
  active,
  onSelect,
}: {
  entry: PluginEntry;
  rail: boolean;
  active: boolean;
  onSelect: () => void;
}) {
  const { manifest, enabled } = entry;
  const networks = manifest.networks.map((n) => NETWORK[n]).join(", ");
  return (
    <button
      onClick={onSelect}
      aria-current={active ? "page" : undefined}
      title={
        rail ? `${manifest.name}${enabled ? "" : " (off)"} · ${networks}` : manifest.description
      }
      className={cn(
        "relative flex w-full items-center rounded-[10px] text-left transition-colors",
        rail ? "flex-col justify-center gap-1 px-1 py-2" : "h-12 gap-2.5 px-2",
        active ? "bg-surface-2 ring-1 ring-border" : "hover:bg-surface-2/60",
      )}
    >
      {active && (
        <span
          aria-hidden="true"
          className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-primary"
        />
      )}
      <PluginMonogram
        manifest={manifest}
        size={30}
        className={cn(!enabled && "opacity-40 grayscale")}
      />
      {rail && (
        <span
          className={cn(
            "line-clamp-2 block w-full text-center text-[11px] font-medium leading-tight",
            active ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {manifest.name}
        </span>
      )}
      {!rail && (
        <>
          <span className="min-w-0 flex-1">
            <span
              className={cn(
                "block truncate text-sm font-medium",
                enabled ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {manifest.name}
            </span>
            <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
              {manifest.networks.map((n) => (
                <span
                  key={n}
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ background: `var(--series-${n})` }}
                />
              ))}
              <span className="truncate">{networks.replace(/QIE /g, "")}</span>
            </span>
          </span>
          {enabled ? (
            <span className="h-2 w-2 shrink-0 rounded-full bg-success" title="On" />
          ) : (
            <span className="shrink-0 rounded-full bg-surface-2 px-1.5 text-[11px] text-muted-foreground">
              Off
            </span>
          )}
        </>
      )}
    </button>
  );
}

/** The bar above a plugin: its name and what you can do with it. */
function PluginBar({ entry }: { entry: PluginEntry }) {
  const { manifest, enabled } = entry;
  const setEnabled = usePluginStore((s) => s.setEnabled);
  return (
    <>
      <h1 className="min-w-0 truncate text-sm font-semibold text-foreground">{manifest.name}</h1>
      <span className="hidden sm:inline-flex">
        <TrustBadge official={entry.official} />
      </span>
      <span className="flex-1" />
      {enabled && manifest.panel && (
        <Link
          to="/launchkit/editor"
          search={{ plugin: manifest.id }}
          title="Open it beside the editor"
          className="inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-border px-2.5 text-sm text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary"
        >
          <Columns2 className="h-4 w-4" />
          <span className="hidden md:inline">Beside editor</span>
        </Link>
      )}
      {manifest.homepage && (
        <a
          href={manifest.homepage}
          target="_blank"
          rel="noopener noreferrer"
          title={`Open ${manifest.homepage} in a new tab`}
          className="inline-flex h-8 items-center gap-1.5 rounded-[10px] px-2 text-sm text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
        >
          <ExternalLink className="h-4 w-4" />
          <span className="hidden lg:inline">Open in new tab</span>
        </a>
      )}
      <Switch
        checked={enabled}
        onChange={(on) => setEnabled(manifest.id, on)}
        label={`${manifest.name} on`}
      />
    </>
  );
}

function TurnedOff({ entry }: { entry: PluginEntry }) {
  const setEnabled = usePluginStore((s) => s.setEnabled);
  const { manifest } = entry;
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="flex max-w-sm flex-col items-center text-center">
        <PluginMonogram manifest={manifest} size={56} className="opacity-50 grayscale" />
        <p className="mt-4 text-base font-semibold text-foreground">
          {manifest.name} is turned off
        </p>
        <p className="mt-1 text-sm text-muted-foreground">{manifest.description}</p>
        <button
          onClick={() => setEnabled(manifest.id, true)}
          className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-[10px] bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary-hover"
        >
          <Power className="h-4 w-4" /> Enable
        </button>
      </div>
    </div>
  );
}

function NoPanel({ entry }: { entry: PluginEntry }) {
  const { manifest } = entry;
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="flex max-w-sm flex-col items-center text-center">
        <PluginMonogram manifest={manifest} size={56} />
        <p className="mt-4 text-base font-semibold text-foreground">{manifest.name}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          This plugin has no panel: it adds{" "}
          {manifest.commands?.length ? "terminal commands" : "code and context"} in the editor.
        </p>
        <Link
          to="/launchkit/editor"
          className="mt-5 inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-border px-4 text-sm font-medium text-foreground hover:border-primary/60 hover:text-primary"
        >
          Open the editor
        </Link>
      </div>
    </div>
  );
}

/** Manage: trust notes, every plugin's switch, adding by URL, building. */
function ManageView({
  plugins,
  install,
  onInstalled,
}: {
  plugins: PluginEntry[];
  install?: string;
  onInstalled: () => void;
}) {
  const official = plugins.filter((x) => x.official);
  const added = plugins.filter((x) => !x.official);
  const listed = LISTED_PLUGINS.filter((l) => !plugins.some((x) => x.manifest.id === l.id));
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-4xl px-4 pb-16 pt-6 md:px-8">
        <h2 className="text-xl font-semibold tracking-tight text-foreground">QIE Apps</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          QIE tools inside DevStation: swap, lend, names and test QIE, next to your code.
        </p>

        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <Fact
            icon={<ShieldCheck className="h-4 w-4" />}
            tone="success"
            title={`${official.length} official plugins`}
            text="Reviewed by DevStation and installed for you."
          />
          <Fact
            icon={<Lock className="h-4 w-4" />}
            tone="info"
            title="Sandboxed"
            text="No access to your files, keys or pages."
          />
          <Fact
            icon={<Wallet className="h-4 w-4" />}
            tone="primary"
            title="You approve every transaction"
            text="Each one shows on DevStation's review screen."
          />
        </div>

        <SectionTitle title="Installed" sub="Switch any off; official ones stay installed" />
        <div className="divide-y divide-border overflow-hidden rounded-[16px] border border-border bg-surface">
          {[...official, ...added].map((x) => (
            <ManageRow key={x.manifest.id} entry={x} />
          ))}
        </div>

        {listed.length > 0 && (
          <>
            <SectionTitle title="Partner plugins" sub="Reviewed for listing; still sandboxed" />
            <div className="grid gap-3 md:grid-cols-2">
              {listed.map((l) => (
                <div
                  key={l.id}
                  className="flex items-start gap-3 rounded-[16px] border border-border bg-surface p-4"
                >
                  <PluginMonogram manifest={{ id: l.id, name: l.name }} size={40} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[15.5px] font-semibold text-foreground">{l.name}</p>
                    <p className="text-xs text-muted-foreground">{l.publisher}</p>
                    <p
                      className="mt-1.5 line-clamp-2 text-sm text-muted-foreground"
                      title={l.description}
                    >
                      {l.description}
                    </p>
                    <Link
                      to="/launchkit/plugins"
                      search={{ install: l.manifestUrl, p: MANAGE }}
                      className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-primary/60 px-3 text-xs font-semibold text-primary transition-colors hover:bg-primary/10"
                    >
                      Review and add
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        <AddPlugin initialUrl={install} onDone={onInstalled} />

        <div className="mt-4 grid gap-4 md:grid-cols-[1.6fr_1fr]">
          <div className="rounded-[16px] border border-border bg-surface p-5">
            <div className="flex items-start gap-3">
              <IconTile>
                <Code2 className="h-4 w-4" />
              </IconTile>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[15.5px] font-semibold text-foreground">Build a plugin</p>
                  <Link
                    to="/docs/plugins"
                    className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                  >
                    Guide <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  A manifest and a sandboxed page using DevStation&apos;s SDK. Submit it to be
                  listed here.
                </p>
              </div>
            </div>
            <SubmitPlugin />
          </div>
          <Link
            to="/launchkit/remix"
            className="group flex flex-col justify-between gap-4 rounded-[16px] border border-border bg-surface p-5 transition-colors hover:border-primary/50"
          >
            <div className="flex items-start gap-3">
              <IconTile>
                <Puzzle className="h-4 w-4" />
              </IconTile>
              <div>
                <p className="text-[15.5px] font-semibold text-foreground">QIE for Remix</p>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  The same QIE tools inside the Remix IDE.
                </p>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 text-sm font-medium text-primary">
              Open Remix IDE{" "}
              <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
            </span>
          </Link>
        </div>
      </div>
    </div>
  );
}

/** One installed plugin in Manage: its switch, permissions, code and commands. */
function ManageRow({ entry }: { entry: PluginEntry }) {
  const { manifest, official, enabled } = entry;
  const setEnabled = usePluginStore((s) => s.setEnabled);
  const remove = usePluginStore((s) => s.remove);
  const navigate = useNavigate();
  const perms = manifest.permissions.filter((perm) => entry.granted.includes(perm));

  const addSnippet = (path: string, code: string) => {
    const ws = useWorkspaceStore.getState();
    ws.hydrate();
    const full = `plugins/${manifest.id}/${path}`;
    // Snippets that import a sibling come with it.
    const siblings = (manifest.snippets ?? []).filter(
      (s) => s.path !== path && code.includes(`"./${s.path}"`),
    );
    ws.importEntries([
      { path: full, content: code },
      ...siblings.map((s) => ({ path: `plugins/${manifest.id}/${s.path}`, content: s.code })),
    ]);
    toast.success(`Added ${full}`, {
      action: { label: "Open editor", onClick: () => void navigate({ to: "/launchkit/editor" }) },
    });
  };

  return (
    <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
      <div className={cn("flex min-w-0 flex-1 gap-3", !enabled && "opacity-60")}>
        <PluginMonogram manifest={manifest} size={40} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[15.5px] font-semibold text-foreground">{manifest.name}</span>
            <span className="font-mono text-[11.5px] text-meta">v{manifest.version}</span>
            <TrustBadge official={official} />
            {manifest.networks.map((n) => (
              <NetworkBadge key={n} chainId={n} />
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{manifest.publisher}</p>
          <p className="mt-1.5 text-sm text-muted-foreground">{manifest.description}</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <PermissionChip icon={Network} label="Read chain" title={READS} />
            {perms.map((perm) => (
              <PermissionChip
                key={perm}
                icon={PERMISSION_UI[perm].icon}
                label={PERMISSION_UI[perm].label}
                title={PERMISSIONS[perm]}
              />
            ))}
            {manifest.commands?.map((c) => (
              <code
                key={c.name}
                title={`${c.usage}: ${c.about}`}
                className="rounded-[6px] bg-surface-2 px-1.5 py-0.5 font-mono text-[11.5px] text-muted-foreground"
              >
                {manifest.id} {c.name}
              </code>
            ))}
            {manifest.snippets?.map((s) => (
              <button
                key={s.path}
                onClick={() => addSnippet(s.path, s.code)}
                title={`Add ${s.name} to the editor`}
                className="inline-flex max-w-full items-center gap-1 rounded-[6px] border border-border px-1.5 py-0.5 font-mono text-[11.5px] text-muted-foreground transition-colors hover:border-primary hover:text-primary"
              >
                <FilePlus className="h-3 w-3 shrink-0" />
                <span className="truncate">{s.path}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 pl-[52px] sm:pl-0">
        {!official && (
          <button
            onClick={() => {
              remove(manifest.id);
              toast.success(`Removed ${manifest.name}`);
            }}
            className="inline-flex h-8 items-center gap-1 rounded-[8px] px-2 text-xs text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="h-3.5 w-3.5" /> Remove
          </button>
        )}
        <Switch
          checked={enabled}
          onChange={(on) => setEnabled(manifest.id, on)}
          label={`${manifest.name} on`}
        />
      </div>
    </div>
  );
}

function SectionTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="mb-3 mt-8 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h2 className="text-base font-semibold tracking-tight text-foreground">{title}</h2>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

function IconTile({ children }: { children: ReactNode }) {
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-primary/10 text-primary">
      {children}
    </span>
  );
}

function Fact({
  icon,
  title,
  text,
  tone,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  tone: "success" | "info" | "primary";
}) {
  return (
    <div className="flex items-start gap-3 rounded-[14px] border border-border bg-surface p-4">
      <span
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px]",
          tone === "success" && "bg-success/12 text-success",
          tone === "info" && "bg-info/12 text-info",
          tone === "primary" && "bg-primary/12 text-primary",
        )}
      >
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-foreground">{title}</p>
        <p className="text-xs text-muted-foreground">{text}</p>
      </div>
    </div>
  );
}

function NetworkBadge({ chainId }: { chainId: number }) {
  return (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-border bg-background/60 px-2.5 text-[12px] font-medium text-foreground">
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ background: `var(--series-${chainId})` }}
        aria-hidden="true"
      />
      {NETWORK[chainId]}
    </span>
  );
}

function TrustBadge({ official }: { official: boolean }) {
  return official ? (
    <span className="inline-flex h-6 items-center gap-1 rounded-full bg-success/12 px-2.5 text-[12px] font-medium text-success">
      <ShieldCheck className="h-3.5 w-3.5" /> Official
    </span>
  ) : (
    <span className="inline-flex h-6 items-center gap-1 rounded-full bg-warning/12 px-2.5 text-[12px] font-medium text-warning">
      <ShieldAlert className="h-3.5 w-3.5" /> Unreviewed
    </span>
  );
}

function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={checked ? "On: turn it off" : "Off: turn it on"}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-6 w-10 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        checked ? "border-primary bg-primary" : "border-border bg-surface-2",
      )}
    >
      <span
        className={cn(
          "inline-block h-[18px] w-[18px] rounded-full bg-white shadow transition-transform motion-reduce:transition-none",
          checked ? "translate-x-[18px]" : "translate-x-[2px]",
        )}
      />
    </button>
  );
}

function PermissionChip({
  icon: Icon,
  label,
  title,
}: {
  icon: typeof Wallet;
  label: string;
  title: string;
}) {
  return (
    <span
      title={title}
      className="inline-flex h-6 items-center gap-1 rounded-[7px] bg-surface-2 px-2 text-[12px] text-muted-foreground"
    >
      <Icon className="h-3 w-3" /> {label}
    </span>
  );
}

function AddPlugin({ initialUrl, onDone }: { initialUrl?: string; onDone: () => void }) {
  const [url, setUrl] = useState(initialUrl ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ manifest: PluginManifest; url: string } | null>(null);
  const [granted, setGranted] = useState<Permission[]>([]);
  const install = usePluginStore((s) => s.install);

  const check = async (target: string) => {
    setLoading(true);
    setError(null);
    setPending(null);
    const r = await fetchManifest(target);
    setLoading(false);
    if (!r.ok) return setError(r.reason);
    setPending({ manifest: r.manifest, url: target.trim() });
    setGranted([...r.manifest.permissions]);
  };

  // An "Add to DevStation" link: show what it is, never install unasked.
  useEffect(() => {
    if (initialUrl) void check(initialUrl);
  }, [initialUrl]);

  const confirm = () => {
    if (!pending) return;
    const problem = install(pending.manifest, pending.url, granted);
    if (problem) return setError(problem);
    toast.success(`${pending.manifest.name} added`, {
      description: "It is in the editor's Plugins panel.",
    });
    setPending(null);
    setUrl("");
    onDone();
  };

  return (
    <div id="add" className="mt-10 rounded-[16px] border border-border bg-surface p-5">
      <div className="flex items-start gap-3">
        <IconTile>
          <Link2 className="h-4 w-4" />
        </IconTile>
        <div className="min-w-0">
          <p className="text-[15.5px] font-semibold text-foreground">Add a plugin by URL</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Paste a partner&apos;s manifest URL. You see what it is and what it asks for before
            anything is installed.
          </p>
        </div>
      </div>
      <form
        className="mt-4 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          void check(url);
        }}
      >
        <label className="flex h-10 min-w-0 items-center gap-2 rounded-[12px] sm:flex-1 border border-border bg-background px-3 transition-colors focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/20">
          <Link2 className="h-4 w-4 shrink-0 text-meta" />
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://partner.example/devstation-plugin.json"
            aria-label="Manifest URL"
            className="h-full min-w-0 flex-1 bg-transparent font-mono text-xs text-foreground outline-none placeholder:text-meta"
          />
        </label>
        <button
          type="submit"
          disabled={loading || !url.trim()}
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[12px] border border-primary/70 px-4 text-sm font-semibold text-primary transition-colors hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {loading && <Loader2 className="h-4 w-4 animate-spin" />} Check
        </button>
      </form>
      {error && (
        <p className="mt-3 flex items-start gap-2 rounded-[10px] bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /> {error}
        </p>
      )}

      {pending && (
        <ReviewInstall
          manifest={pending.manifest}
          granted={granted}
          setGranted={setGranted}
          onConfirm={confirm}
          onCancel={() => {
            setPending(null);
            onDone();
          }}
        />
      )}
    </div>
  );
}

/** The review screen for a plugin added by URL: what it is, where its page
 *  comes from, and each permission, before anything is installed. */
function ReviewInstall({
  manifest,
  granted,
  setGranted,
  onConfirm,
  onCancel,
}: {
  manifest: PluginManifest;
  granted: Permission[];
  setGranted: (fn: (g: Permission[]) => Permission[]) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const panelHost =
    manifest.panel && "url" in manifest.panel ? new URL(manifest.panel.url).host : null;
  return (
    <div className="mt-4 overflow-hidden rounded-[14px] border border-warning/40 bg-warning/[0.04] animate-in fade-in slide-in-from-bottom-1 duration-200 motion-reduce:animate-none">
      <div className="flex flex-wrap items-start gap-3 p-4">
        <PluginMonogram manifest={manifest} size={44} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-base font-semibold text-foreground">{manifest.name}</p>
            <span className="font-mono text-[11.5px] text-meta">v{manifest.version}</span>
            <TrustBadge official={false} />
          </div>
          <p className="text-xs text-muted-foreground">by {manifest.publisher}</p>
          <p className="mt-2 text-sm text-muted-foreground">{manifest.description}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {manifest.networks.map((n) => (
              <NetworkBadge key={n} chainId={n} />
            ))}
          </div>
        </div>
      </div>

      <div className="mx-4 flex items-start gap-2.5 rounded-[10px] border border-warning/30 bg-background/60 p-3 text-sm">
        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
        <div className="space-y-0.5">
          <p className="font-medium text-foreground">Unreviewed · sandboxed</p>
          <p className="text-xs text-muted-foreground">
            It runs sandboxed: no access to your files, keys or pages. Every transaction it asks for
            needs your approval.
            {panelHost && (
              <>
                {" "}
                Its panel loads from <span className="font-mono text-foreground">{panelHost}</span>.
              </>
            )}
          </p>
        </div>
      </div>

      <div className="p-4">
        <p className="mb-2 text-[11.5px] font-semibold uppercase tracking-wider text-meta">
          Permissions
        </p>
        <div className="divide-y divide-border overflow-hidden rounded-[10px] border border-border bg-background/60">
          <PermissionRow icon={Network} text={READS} checked disabled />
          {manifest.permissions.map((perm) => (
            <PermissionRow
              key={perm}
              icon={PERMISSION_UI[perm].icon}
              text={PERMISSIONS[perm]}
              checked={granted.includes(perm)}
              onChange={(on) =>
                setGranted((g) => (on ? [...g, perm] : g.filter((x) => x !== perm)))
              }
            />
          ))}
        </div>
        {manifest.permissions.length > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            Untick what you don&apos;t want it to have: it gets only what is ticked.
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            onClick={onConfirm}
            className="inline-flex h-10 items-center gap-1.5 rounded-[12px] bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary-hover"
          >
            Add plugin
          </button>
          <button
            onClick={onCancel}
            className="inline-flex h-10 items-center rounded-[12px] border border-border px-4 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

function PermissionRow({
  icon: Icon,
  text,
  checked,
  disabled,
  onChange,
}: {
  icon: typeof Wallet;
  text: string;
  checked: boolean;
  disabled?: boolean;
  onChange?: (on: boolean) => void;
}) {
  return (
    <label
      className={cn(
        "flex items-center gap-3 px-3 py-2.5 text-sm",
        disabled ? "cursor-default" : "cursor-pointer hover:bg-surface-2/60",
      )}
    >
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-surface-2 text-muted-foreground">
        <Icon className="h-3.5 w-3.5" />
      </span>
      <span className={cn("flex-1", checked ? "text-foreground" : "text-muted-foreground")}>
        {text}
      </span>
      {disabled ? (
        <span className="text-[11.5px] text-meta">Always</span>
      ) : (
        <input
          type="checkbox"
          className="h-4 w-4 accent-primary"
          checked={checked}
          onChange={(e) => onChange?.(e.target.checked)}
        />
      )}
    </label>
  );
}

function SubmitPlugin() {
  const [manifestUrl, setManifestUrl] = useState("");
  const [contact, setContact] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);

  if (done) {
    return (
      <p className="mt-4 rounded-[10px] bg-success/10 px-3 py-2 text-sm text-success">
        Submitted. We&apos;ll be in touch.
      </p>
    );
  }
  const field =
    "h-10 min-w-0 rounded-[12px] border border-border bg-background px-3 text-sm text-foreground outline-none transition-colors placeholder:text-meta focus:border-primary/60 focus:ring-2 focus:ring-primary/20";
  return (
    <form
      className="mt-4 space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setSending(true);
        const res = await fetch("/api/plugins", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ manifestUrl, contact }),
        }).catch(() => null);
        setSending(false);
        const body = (await res?.json().catch(() => null)) as { message?: string } | null;
        if (res?.ok) setDone(true);
        else toast.error(body?.message ?? "Could not send it. Try again shortly.");
      }}
    >
      <p className="text-[11.5px] font-semibold uppercase tracking-wider text-meta">
        Submit for listing
      </p>
      <div className="flex flex-col gap-2 md:flex-row">
        <input
          value={manifestUrl}
          onChange={(e) => setManifestUrl(e.target.value)}
          placeholder="Manifest URL (https://…)"
          aria-label="Manifest URL"
          className={cn(field, "font-mono text-xs md:flex-1")}
        />
        <input
          value={contact}
          onChange={(e) => setContact(e.target.value)}
          placeholder="Email or Telegram"
          aria-label="Contact"
          className={cn(field, "md:w-48")}
        />
        <button
          type="submit"
          disabled={sending || !manifestUrl.trim() || !contact.trim()}
          className="inline-flex h-10 items-center justify-center rounded-[12px] border border-primary/70 px-4 text-sm font-semibold text-primary transition-colors hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {sending ? "Sending…" : "Submit"}
        </button>
      </div>
    </form>
  );
}
