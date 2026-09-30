import { useEffect, useRef, useState } from "react";

const SKIP = /(^|\/)(\.env(?:\..*)?|\.npmrc|\.pypirc|\.netrc|id_(rsa|ed25519)|node_modules|\.git)(\/|$)/i;

export function ProjectImport({ close }: { close: () => void }) {
  const [mode, setMode] = useState<"github" | "files">("github");
  const [repo, setRepo] = useState("");
  const [title, setTitle] = useState("");
  const [selection, setSelection] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const folder = useRef<HTMLInputElement>(null);
  useEffect(() => { folder.current?.setAttribute("webkitdirectory", ""); }, [mode]);

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setProblem("");
    try {
      let body: unknown;
      if (mode === "github") {
        body = { kind: "github", repo: repo.trim(), ...(title.trim() ? { title: title.trim() } : {}) };
      } else {
        if (!selection.length) throw new Error("Choose a folder or source files.");
        if (selection.length > 1000 || selection.reduce((total, file) => total + file.size, 0) > 10_000_000) throw new Error("Choose up to 1,000 files totaling less than 10 MB.");
        const files: Record<string, string> = {};
        for (const file of selection) {
          const path = file.webkitRelativePath || file.name;
          if (SKIP.test(path) || /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|zip|pdf|lock)$/i.test(path)) continue;
          files[path] = await file.text();
        }
        body = { kind: "files", title: title.trim() || "Imported project", files };
      }
      const response = await fetch("/api/project-import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json() as { projectId?: string; error?: string };
      if (!response.ok || !result.projectId) throw new Error(result.error || "Project import failed.");
      window.location.assign(`/projects/${result.projectId}`);
    } catch (error) { setProblem(error instanceof Error ? error.message : "Project import failed."); }
    finally { setBusy(false); }
  }

  return <div role="dialog" aria-modal="true" aria-label="Import a project" className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4">
    <form onSubmit={(event) => void submit(event)} className="w-full max-w-lg border border-border bg-surface p-6">
      <div className="flex items-center justify-between"><h2 className="text-xl font-semibold">Import a project</h2><button type="button" onClick={close} aria-label="Close import" className="text-muted-foreground">Close</button></div>
      <p className="mt-2 text-sm text-muted-foreground">Bring existing code into a persistent DevStation project, then tell the agent what to change.</p>
      <div className="mt-5 flex gap-5 border-b border-border text-sm"><button type="button" onClick={() => setMode("github")} className={`pb-2 ${mode === "github" ? "border-b-2 border-primary" : "text-muted-foreground"}`}>Public GitHub repository</button><button type="button" onClick={() => setMode("files")} className={`pb-2 ${mode === "files" ? "border-b-2 border-primary" : "text-muted-foreground"}`}>Files or folder</button></div>
      {mode === "github" ? <label className="mt-5 block text-sm">Repository URL or owner/name<input required value={repo} onChange={(event) => setRepo(event.target.value)} placeholder="owner/repository" className="mt-2 w-full border border-border bg-background p-3" /></label>
        : <div className="mt-5 space-y-3 text-sm"><label className="block">Choose a folder<input ref={folder} type="file" multiple onChange={(event) => setSelection(Array.from(event.target.files || []))} className="mt-2 block w-full text-xs" /></label><label className="block">Or choose files<input type="file" multiple onChange={(event) => setSelection(Array.from(event.target.files || []))} className="mt-2 block w-full text-xs" /></label><p className="text-muted-foreground">{selection.length} files selected. Credential files are skipped.</p></div>}
      <label className="mt-5 block text-sm">Project name <span className="text-muted-foreground">{mode === "github" ? "(optional)" : ""}</span><input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="My project" className="mt-2 w-full border border-border bg-background p-3" /></label>
      {problem && <p role="alert" className="mt-4 text-sm text-warning">{problem}</p>}
      <button type="submit" disabled={busy} className="mt-6 bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50">{busy ? "Importing…" : "Import project"}</button>
    </form>
  </div>;
}
