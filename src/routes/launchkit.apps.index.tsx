import { useEffect, useRef, useState, type ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight, Check, Pencil, Trash2, Wand2, X } from "lucide-react";
import { fileCount, useProjects, type AppProject } from "@/lib/appgen/projects";
import { CODING_AGENT_URL } from "@/lib/site-hosts";

// The apps kept in this browser: cloned from the Marketplace, made with
// `build` in the editor's terminal, or left by the builder that used to live
// in the console.
//
// Apps built from a prompt are built in Roots, DevStation's coding agent,
// which is its own site and keeps its own apps. This page used to make a local
// project and then send you to Roots, which never saw it: you arrived at an
// empty Roots and an empty app was left behind here. Now it links to Roots in
// a new tab and keeps what is here viewable, renameable and deletable.

export const Route = createFileRoute("/launchkit/apps/")({
  head: () => ({ meta: [{ title: "Apps: DevStation" }] }),
  component: AppsPage,
});

function when(ts: number): string {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? "yesterday" : `${d}d ago`;
}

/** Row actions: shown on hover, and whenever keyboard focus is in the row. */
const ROW_ACTION =
  "rounded text-meta opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-primary";

function OpenRoots({ className, children }: { className: string; children: ReactNode }) {
  return (
    <a href={CODING_AGENT_URL} target="_blank" rel="noopener" className={className}>
      {children}
    </a>
  );
}

function AppsPage() {
  const { projects, hydrate, rename, remove } = useProjects();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Read storage after mount, never during render, so the server and the first
  // client render agree.
  useEffect(() => hydrate(), [hydrate]);
  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const commitRename = (p: AppProject) => {
    rename(p.id, draft);
    setEditing(null);
  };

  return (
    <div className="mx-auto max-w-4xl py-6 px-5 sm:px-8 lg:px-12">
      <div className="mb-5 flex items-center justify-between gap-3">
        <div>
          <h1 className="font-mono text-sm font-bold text-foreground">Apps</h1>
          <p className="mt-1 max-w-xl font-mono text-[11px] leading-relaxed text-muted-foreground">
            Apps you clone from the Marketplace, or make with <code>build</code> in the
            editor&apos;s terminal, are kept here, in this browser. Apps built in Roots,
            DevStation&apos;s coding agent, live on Roots.
          </p>
        </div>
        <OpenRoots className="inline-flex shrink-0 items-center gap-1.5 rounded bg-primary px-3 py-1.5 font-mono text-xs font-medium text-primary-foreground hover:bg-primary-hover">
          Open Roots <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
          <span className="sr-only">(opens in a new tab)</span>
        </OpenRoots>
      </div>

      {projects.length === 0 ? (
        <div className="rounded border border-dashed border-border p-10 text-center">
          <Wand2 className="mx-auto h-5 w-5 text-meta" aria-hidden />
          <p className="mt-3 font-mono text-xs text-muted-foreground">No apps in this browser.</p>
          <OpenRoots className="mt-4 inline-flex items-center gap-1.5 rounded border border-primary px-3 py-1.5 font-mono text-[11px] text-primary hover:bg-primary/10">
            Build one in Roots <ArrowUpRight className="h-3 w-3" aria-hidden />
            <span className="sr-only">(opens in a new tab)</span>
          </OpenRoots>
        </div>
      ) : (
        <ul className="space-y-2">
          {projects.map((p) => (
            <li
              key={p.id}
              className="group flex items-center gap-3 rounded border border-border bg-surface px-3 py-2.5 transition hover:border-primary/50"
            >
              {editing === p.id ? (
                <>
                  <input
                    ref={inputRef}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitRename(p);
                      if (e.key === "Escape") setEditing(null);
                    }}
                    aria-label={`New name for ${p.name}`}
                    className="min-w-0 flex-1 rounded border border-primary bg-background px-2 py-1 font-mono text-xs text-foreground focus:outline-none"
                  />
                  <button
                    onClick={() => commitRename(p)}
                    title="Save"
                    aria-label="Save name"
                    className="text-meta hover:text-success"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden />
                  </button>
                  <button
                    onClick={() => setEditing(null)}
                    title="Cancel"
                    aria-label="Cancel rename"
                    className="text-meta hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </>
              ) : (
                <>
                  {/* Clicking an app opens its details: who built it, what is
                      in it, where it is published. */}
                  <Link
                    to="/launchkit/apps/$id"
                    params={{ id: p.id }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate font-mono text-xs font-medium text-foreground">
                      {p.name}
                    </div>
                    <div className="mt-0.5 font-mono text-[10.5px] text-meta">
                      {fileCount(p)} files · {p.history.length} messages · {when(p.updatedAt)}
                    </div>
                  </Link>

                  {confirming === p.id ? (
                    <>
                      <span className="font-mono text-[10.5px] text-danger">Delete {p.name}?</span>
                      <button
                        onClick={() => {
                          remove(p.id);
                          setConfirming(null);
                        }}
                        className="rounded border border-danger px-2 py-0.5 font-mono text-[10.5px] text-danger hover:bg-danger/10"
                      >
                        Yes
                      </button>
                      <button
                        onClick={() => setConfirming(null)}
                        className="font-mono text-[10.5px] text-meta hover:text-foreground"
                      >
                        No
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => {
                          setDraft(p.name);
                          setEditing(p.id);
                        }}
                        title="Rename"
                        aria-label={`Rename ${p.name}`}
                        className={`${ROW_ACTION} hover:text-foreground`}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden />
                      </button>
                      <button
                        onClick={() => setConfirming(p.id)}
                        title="Delete"
                        aria-label={`Delete ${p.name}`}
                        className={`${ROW_ACTION} hover:text-danger`}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <p className="mt-5 font-mono text-[10.5px] text-meta">
        Stored in this browser: clearing its site data removes them. Open one to download its files
        or push them to GitHub.
      </p>
    </div>
  );
}
