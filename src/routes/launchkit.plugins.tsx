import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import {
  ExternalLink,
  FilePlus,
  Loader2,
  PanelRight,
  Puzzle,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { ClientOnly } from "@/components/shared/ClientOnly";
import { PluginFrame } from "@/components/plugins/PluginFrame";
import { cn } from "@/lib/utils";
import { PERMISSIONS, type Permission, type PluginManifest } from "@/lib/plugins/manifest";
import { fetchManifest, usePluginStore, usePlugins, type PluginEntry } from "@/lib/plugins/store";
import { useWorkspaceStore } from "@/lib/workspace-store";
import { LISTED_PLUGINS } from "@/lib/plugins/listed";

// Plugins: QIE's tools inside DevStation. The official ones come installed;
// partners publish a manifest and anyone can add it by URL (or by an
// "Add to DevStation" link: /launchkit/plugins?install=<manifest URL>).

export const Route = createFileRoute("/launchkit/plugins")({
  validateSearch: z.object({ install: z.string().max(500).optional() }),
  head: () => ({ meta: [{ title: "Plugins: DevStation" }] }),
  component: () => (
    <ClientOnly fallback={null}>
      <PluginsPage />
    </ClientOnly>
  ),
});

const NETWORK: Record<number, string> = { 1983: "QIE Testnet", 1990: "QIE Mainnet" };

function PluginsPage() {
  const { install } = Route.useSearch();
  const navigate = useNavigate();
  const hydrate = usePluginStore((s) => s.hydrate);
  useEffect(() => hydrate(), [hydrate]);
  const plugins = usePlugins();
  const [open, setOpen] = useState<PluginEntry | null>(null);

  const official = plugins.filter((p) => p.official);
  const added = plugins.filter((p) => !p.official);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 md:px-8">
      <PageHeader
        breadcrumb={["LaunchKit", "Plugins"]}
        title="Plugins"
        subtitle="QIE's tools inside DevStation: swap on QIEDEX, lend on QIELend, resolve .qie names, get test QIE. Each one adds a panel beside the editor, terminal commands, contract code and context for the AI."
      />

      <h2 className="mb-2 mt-6 font-mono text-xs uppercase tracking-wider text-meta">Official</h2>
      <div className="grid gap-3 md:grid-cols-2">
        {official.map((p) => (
          <PluginCard key={p.manifest.id} entry={p} onOpen={() => setOpen(p)} />
        ))}
      </div>

      <h2 className="mb-2 mt-8 font-mono text-xs uppercase tracking-wider text-meta">
        Added by you
      </h2>
      {added.length === 0 ? (
        <p className="font-mono text-xs text-muted-foreground">
          None yet. Partners publish plugins as a manifest URL; add one below.
        </p>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {added.map((p) => (
            <PluginCard key={p.manifest.id} entry={p} onOpen={() => setOpen(p)} />
          ))}
        </div>
      )}

      {LISTED_PLUGINS.some((l) => !plugins.some((p) => p.manifest.id === l.id)) && (
        <>
          <h2 className="mb-2 mt-8 font-mono text-xs uppercase tracking-wider text-meta">
            From partners, reviewed by DevStation
          </h2>
          <div className="grid gap-3 md:grid-cols-2">
            {LISTED_PLUGINS.filter((l) => !plugins.some((p) => p.manifest.id === l.id)).map((l) => (
              <div key={l.id} className="rounded border border-border bg-surface p-4">
                <p className="font-mono text-sm text-foreground">{l.name}</p>
                <p className="font-mono text-[11px] text-meta">{l.publisher}</p>
                <p className="mt-2 text-sm text-muted-foreground">{l.description}</p>
                <Link
                  to="/launchkit/plugins"
                  search={{ install: l.manifestUrl }}
                  className="mt-3 inline-flex rounded border border-primary px-2.5 py-1 font-mono text-[11px] text-primary hover:bg-primary/10"
                >
                  Add
                </Link>
              </div>
            ))}
          </div>
        </>
      )}

      <AddPlugin
        initialUrl={install}
        onDone={() => void navigate({ to: "/launchkit/plugins", search: {}, replace: true })}
      />

      <div className="mt-8 rounded border border-border bg-surface p-4 font-mono text-xs text-muted-foreground">
        <p className="text-foreground">Build a plugin</p>
        <p className="mt-1">
          A plugin is a JSON manifest and, optionally, a web page that runs sandboxed in DevStation
          and uses a small SDK to read QIE, send transactions through the review screen, add files
          and terminal commands. No change to DevStation is needed.{" "}
          <Link to="/docs/plugins" className="text-primary">
            Read the guide
          </Link>
          .
        </p>
        <SubmitPlugin />
      </div>

      {open && <PanelModal entry={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Badge({ manifest }: { manifest: PluginManifest }) {
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-border bg-background font-mono text-xs font-semibold text-primary">
      {manifest.badge ?? manifest.name.slice(0, 2).toUpperCase()}
    </span>
  );
}

function PluginCard({ entry, onOpen }: { entry: PluginEntry; onOpen: () => void }) {
  const { manifest, official, enabled } = entry;
  const setEnabled = usePluginStore((s) => s.setEnabled);
  const remove = usePluginStore((s) => s.remove);
  const navigate = useNavigate();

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
    <div
      className={cn(
        "flex flex-col rounded border bg-surface p-4",
        enabled ? "border-border" : "border-border/50 opacity-70",
      )}
    >
      <div className="flex items-start gap-3">
        <Badge manifest={manifest} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-semibold text-foreground">{manifest.name}</span>
            <span className="font-mono text-[10px] text-meta">v{manifest.version}</span>
            {official ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-success/40 px-1.5 font-mono text-[10px] text-success">
                <ShieldCheck className="h-3 w-3" /> Official
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-warning/40 px-1.5 font-mono text-[10px] text-warning">
                <ShieldAlert className="h-3 w-3" /> Unreviewed
              </span>
            )}
          </div>
          <p className="font-mono text-[11px] text-meta">
            {manifest.publisher} · {manifest.networks.map((n) => NETWORK[n]).join(", ")}
          </p>
        </div>
        <label className="flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(manifest.id, e.target.checked)}
            className="accent-primary"
          />
          On
        </label>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">{manifest.description}</p>

      {manifest.commands && manifest.commands.length > 0 && (
        <div className="mt-3">
          <p className="font-mono text-[10px] uppercase tracking-wider text-meta">
            Terminal commands
          </p>
          <ul className="mt-1 space-y-0.5 font-mono text-[11px]">
            {manifest.commands.map((c) => (
              <li key={c.name}>
                <span className="text-foreground">{c.usage}</span>{" "}
                <span className="text-meta">{c.about}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {manifest.snippets && manifest.snippets.length > 0 && (
        <div className="mt-3">
          <p className="font-mono text-[10px] uppercase tracking-wider text-meta">Contract code</p>
          <ul className="mt-1 space-y-1">
            {manifest.snippets.map((s) => (
              <li key={s.path} className="flex items-center gap-2 font-mono text-[11px]">
                <button
                  onClick={() => addSnippet(s.path, s.code)}
                  className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-muted-foreground hover:border-primary hover:text-primary"
                  title={s.about}
                >
                  <FilePlus className="h-3 w-3" /> {s.path}
                </button>
                <span className="truncate text-meta">{s.name}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3">
        <p className="font-mono text-[10px] uppercase tracking-wider text-meta">May</p>
        <ul className="mt-1 space-y-0.5 font-mono text-[11px] text-muted-foreground">
          <li>Read QIE contracts and balances</li>
          {manifest.permissions.map((perm) => (
            <li key={perm} className={entry.granted.includes(perm) ? "" : "text-meta line-through"}>
              {PERMISSIONS[perm]}
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
        {manifest.panel && (
          <button
            onClick={onOpen}
            disabled={!enabled}
            className="inline-flex items-center gap-1 rounded bg-primary px-2.5 py-1 font-mono text-[11px] font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
          >
            <PanelRight className="h-3 w-3" /> Open
          </button>
        )}
        <Link
          to="/launchkit/editor"
          className="inline-flex items-center gap-1 rounded border border-border px-2.5 py-1 font-mono text-[11px] text-muted-foreground hover:border-primary hover:text-primary"
        >
          <Puzzle className="h-3 w-3" /> Use in the editor
        </Link>
        {manifest.homepage && (
          <a
            href={manifest.homepage}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-mono text-[11px] text-meta hover:text-foreground"
          >
            <ExternalLink className="h-3 w-3" /> {new URL(manifest.homepage).hostname}
          </a>
        )}
        {!official && (
          <button
            onClick={() => {
              remove(manifest.id);
              toast.success(`Removed ${manifest.name}`);
            }}
            className="ml-auto inline-flex items-center gap-1 font-mono text-[11px] text-meta hover:text-destructive"
          >
            <Trash2 className="h-3 w-3" /> Remove
          </button>
        )}
      </div>
    </div>
  );
}

function PanelModal({ entry, onClose }: { entry: PluginEntry; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={entry.manifest.name}
        onClick={(e) => e.stopPropagation()}
        className="flex h-[80vh] w-full max-w-md flex-col overflow-hidden rounded border border-border bg-[#0d1117]"
      >
        <div className="flex items-center gap-2 border-b border-border px-3 py-2">
          <span className="flex-1 font-mono text-xs text-foreground">{entry.manifest.name}</span>
          <button onClick={onClose} aria-label="Close" className="text-meta hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1">
          <PluginFrame entry={entry} host={{}} />
        </div>
        {!entry.official && (
          <p className="border-t border-border px-3 py-1.5 font-mono text-[10px] text-warning">
            Unreviewed plugin: it runs sandboxed, and anything it sends shows on the review screen.
          </p>
        )}
      </div>
    </div>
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    <div className="mt-8 rounded border border-border bg-surface p-4">
      <p className="font-mono text-xs text-foreground">Add a plugin by URL</p>
      <p className="mt-1 font-mono text-[11px] text-muted-foreground">
        The URL of a plugin's manifest (devstation-plugin.json), from its publisher.
      </p>
      <form
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void check(url);
        }}
      >
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://partner.example/devstation-plugin.json"
          className="min-w-0 flex-1 rounded border border-border bg-background px-2 py-1.5 font-mono text-xs"
        />
        <button
          type="submit"
          disabled={loading || !url.trim()}
          className="inline-flex items-center gap-1 rounded border border-primary px-3 py-1.5 font-mono text-xs text-primary hover:bg-primary/10 disabled:opacity-40"
        >
          {loading && <Loader2 className="h-3 w-3 animate-spin" />} Check
        </button>
      </form>
      {error && <p className="mt-2 font-mono text-[11px] text-destructive">{error}</p>}

      {pending && (
        <div className="mt-3 rounded border border-warning/40 bg-warning/5 p-3">
          <div className="flex items-center gap-2">
            <Badge manifest={pending.manifest} />
            <div>
              <p className="font-mono text-sm text-foreground">
                {pending.manifest.name}{" "}
                <span className="text-[10px] text-meta">v{pending.manifest.version}</span>
              </p>
              <p className="font-mono text-[11px] text-meta">by {pending.manifest.publisher}</p>
            </div>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">{pending.manifest.description}</p>
          <p className="mt-2 font-mono text-[11px] text-warning">
            DevStation has not reviewed this plugin. It runs in a sandbox: it cannot see your files,
            keys or other pages, and every transaction it asks for shows on the review screen for
            you to approve or reject. Its panel is{" "}
            {pending.manifest.panel
              ? "url" in pending.manifest.panel
                ? `loaded from ${new URL(pending.manifest.panel.url).host}`
                : "included in the manifest"
              : "not included"}
            .
          </p>
          {pending.manifest.permissions.length > 0 && (
            <div className="mt-2 space-y-1">
              <p className="font-mono text-[10px] uppercase tracking-wider text-meta">It asks to</p>
              {pending.manifest.permissions.map((perm) => (
                <label
                  key={perm}
                  className="flex items-center gap-2 font-mono text-[11px] text-foreground"
                >
                  <input
                    type="checkbox"
                    className="accent-primary"
                    checked={granted.includes(perm)}
                    onChange={(e) =>
                      setGranted((g) =>
                        e.target.checked ? [...g, perm] : g.filter((x) => x !== perm),
                      )
                    }
                  />
                  {PERMISSIONS[perm]}
                </label>
              ))}
            </div>
          )}
          <div className="mt-3 flex gap-2">
            <button
              onClick={confirm}
              className="rounded bg-primary px-3 py-1.5 font-mono text-xs font-medium text-primary-foreground hover:bg-primary-hover"
            >
              Add plugin
            </button>
            <button
              onClick={() => {
                setPending(null);
                onDone();
              }}
              className="rounded border border-border px-3 py-1.5 font-mono text-xs text-muted-foreground hover:text-foreground"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function SubmitPlugin() {
  const [manifestUrl, setManifestUrl] = useState("");
  const [contact, setContact] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);

  if (done) {
    return (
      <p className="mt-3 text-success">
        Thanks: DevStation will review it and reach you at the contact you gave.
      </p>
    );
  }
  return (
    <form
      className="mt-3 space-y-2"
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
      <p className="text-foreground">Built one? Submit it to be listed here</p>
      <div className="flex flex-col gap-2 md:flex-row">
        <input
          value={manifestUrl}
          onChange={(e) => setManifestUrl(e.target.value)}
          placeholder="Manifest URL (https://…)"
          className="min-w-0 flex-1 rounded border border-border bg-background px-2 py-1.5 text-xs"
        />
        <input
          value={contact}
          onChange={(e) => setContact(e.target.value)}
          placeholder="Email or Telegram"
          className="min-w-0 rounded border border-border bg-background px-2 py-1.5 text-xs md:w-56"
        />
        <button
          type="submit"
          disabled={sending || !manifestUrl.trim() || !contact.trim()}
          className="rounded border border-primary px-3 py-1.5 text-xs text-primary hover:bg-primary/10 disabled:opacity-40"
        >
          {sending ? "Sending…" : "Submit"}
        </button>
      </div>
    </form>
  );
}
