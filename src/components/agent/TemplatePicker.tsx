import { useState } from "react";
import { TEMPLATES } from "@/lib/data/templates";

export function TemplatePicker({ close }: { close: () => void }) {
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  async function start(templateId: string) {
    setBusy(templateId); setProblem("");
    try {
      const response = await fetch("/api/project-template", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ templateId }) });
      const body = await response.json() as { projectId?: string; error?: string };
      if (!response.ok || !body.projectId) throw new Error(body.error || "Could not start this template.");
      window.location.assign(`/projects/${body.projectId}`);
    } catch (error) { setProblem(error instanceof Error ? error.message : "Could not start this template."); setBusy(""); }
  }
  return <div role="dialog" aria-modal="true" aria-label="Choose a starting template" className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4">
    <div className="max-h-[85vh] w-full max-w-2xl overflow-auto border border-border bg-surface p-6">
      <div className="flex items-center justify-between"><h2 className="text-xl font-semibold">Start from a template</h2><button type="button" onClick={close} aria-label="Close templates" className="text-sm text-muted-foreground">Close</button></div>
      <p className="mt-2 text-sm text-muted-foreground">Pick a starting point. The agent will ask what you want to make from it.</p>
      {problem && <p role="alert" className="mt-4 text-sm text-warning">{problem}</p>}
      <div className="mt-6 divide-y divide-border border-t border-border">{TEMPLATES.filter((template) => template.verified).map((template) => <button key={template.id} type="button" disabled={Boolean(busy)} onClick={() => void start(template.id)}
        className="block w-full py-4 text-left disabled:opacity-50"><span className="font-medium hover:text-primary">{template.displayName || template.name}</span><span className="ml-3 font-mono text-[10px] uppercase tracking-wider text-meta">{template.category}</span><p className="mt-1 text-sm text-muted-foreground">{template.description}</p></button>)}</div>
    </div>
  </div>;
}
