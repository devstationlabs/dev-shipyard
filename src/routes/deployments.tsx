import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { browserAccount } from "@/lib/account/browser";
import { SUPPORTED_CHAINS } from "@/lib/chains";

type Deployment = {
  id: string; project_id: string | null; chain_id: number | null;
  environment: string; kind: string; status: string;
  contract_address: string | null; tx_hash: string | null;
  verification_url: string | null; created_at: string;
};
type Project = { id: string; title: string };
type Details = {
  transactionHash: string; transactionUrl: string; status: string; blockNumber: string;
  from: string; to: string | null; gasUsed: string; gasPrice: string; value: string;
  abiAvailable: boolean;
  logs: Array<{ index: number; address: string; event?: string; args?: unknown; topics: readonly string[]; data: string }>;
};

function DeploymentsPage() {
  const [account, setAccount] = useState<"checking" | "in" | "out">("checking");
  const [rows, setRows] = useState<Deployment[]>([]);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState("");
  const [details, setDetails] = useState<Details | null>(null);
  const [detailsError, setDetailsError] = useState("");
  const [projects, setProjects] = useState<Project[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [importProject, setImportProject] = useState("");
  const [importChain, setImportChain] = useState(1983);
  const [importHash, setImportHash] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState("");
  const detailRequest = useRef(0);

  async function showDetails(id: string) {
    const requestNumber = ++detailRequest.current;
    if (openId === id) { setOpenId(""); return; }
    setOpenId(id); setDetails(null); setDetailsError("");
    const response = await fetch(`/api/deployment-details?id=${encodeURIComponent(id)}`).catch(() => null);
    if (requestNumber !== detailRequest.current) return;
    if (!response?.ok) { setDetailsError("The network could not load transaction details right now."); return; }
    setDetails((await response.json() as { details: Details }).details);
  }

  async function importDeployment() {
    if (importBusy) return;
    setImportBusy(true); setImportError("");
    const response = await fetch("/api/deployments", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chainId: importChain, txHash: importHash.trim(), ...(importProject ? { projectId: importProject } : {}) }),
    }).catch(() => null);
    const body = response ? await response.json().catch(() => ({})) as { error?: string; deployment?: Deployment } : null;
    if (!response?.ok) {
      setImportError(body?.error || "DevStation could not check that transaction. Try again shortly.");
    } else {
      const deployment = body?.deployment;
      if (deployment) setRows((current) => [deployment, ...current.filter((item) => item.id !== deployment.id)]);
      setImportHash(""); setImportOpen(false);
    }
    setImportBusy(false);
  }

  useEffect(() => {
    let active = true;
    const client = browserAccount();
    if (!client) { setAccount("out"); return; }
    void client.auth.getUser().then(async ({ data }) => {
      if (!active) return;
      if (!data.user) { setAccount("out"); return; }
      setAccount("in");
      const [response, projectResponse] = await Promise.all([
        fetch("/api/deployments").catch(() => null), fetch("/api/projects").catch(() => null),
      ]);
      if (!active) return;
      if (projectResponse?.ok) setProjects((await projectResponse.json() as { projects: Project[] }).projects || []);
      if (!response?.ok) { setError("Deployment history could not be loaded."); return; }
      setRows((await response.json() as { deployments: Deployment[] }).deployments || []);
    });
    return () => { active = false; };
  }, []);

  return <main className="mx-auto max-w-5xl px-5 py-10 sm:px-8">
    <p className="font-mono text-xs uppercase tracking-widest text-primary">Your work</p>
    <h1 className="mt-2 text-3xl font-semibold tracking-tight">Deployments</h1>
    <p className="mt-2 text-sm text-muted-foreground">Contracts confirmed from a wallet linked to your DevStation account.</p>
    {account === "in" && <div className="mt-6">
      <button type="button" onClick={() => { setImportOpen((open) => !open); setImportError(""); }} className="border border-border px-4 py-2 text-sm hover:border-primary">
        {importOpen ? "Close" : "Add a past deployment"}
      </button>
      {importOpen && <form onSubmit={(event) => { event.preventDefault(); void importDeployment(); }} className="mt-4 max-w-2xl border border-border p-5 text-sm">
        <h2 className="font-semibold">Add a contract you deployed earlier</h2>
        <p className="mt-2 text-muted-foreground">DevStation checks the transaction onchain and confirms its sender belongs to a wallet linked to your account. <Link to="/settings" className="text-primary underline">Link a wallet</Link> first if needed.</p>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <label className="block">Network
            <select value={importChain} onChange={(event) => setImportChain(Number(event.target.value))} className="mt-2 block w-full border border-border bg-background p-3">
              {SUPPORTED_CHAINS.map((chain) => <option key={chain.id} value={chain.id}>{chain.name}</option>)}
            </select>
          </label>
          <label className="block">Project <span className="text-muted-foreground">(optional)</span>
            <select value={importProject} onChange={(event) => setImportProject(event.target.value)} className="mt-2 block w-full border border-border bg-background p-3">
              <option value="">No project yet</option>
              {projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
            </select>
          </label>
        </div>
        <label className="mt-4 block">Deployment transaction hash
          <input value={importHash} onChange={(event) => setImportHash(event.target.value)} required pattern="0x[a-fA-F0-9]{64}" placeholder="0x…" spellCheck={false} autoCapitalize="off" autoComplete="off"
            className="mt-2 block w-full border border-border bg-background p-3 font-mono text-xs" />
        </label>
        {importError && <p role="alert" className="mt-3 text-warning">{importError}</p>}
        <button type="submit" disabled={importBusy} className="mt-5 bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-50">{importBusy ? "Checking transaction…" : "Check and add deployment"}</button>
      </form>}
    </div>}
    {account === "checking" && <p className="mt-10 text-sm text-muted-foreground">Loading deployments…</p>}
    {account === "out" && <p className="mt-10 text-sm text-muted-foreground"><Link to="/login" className="text-primary underline">Sign in</Link> to see your deployments.</p>}
    {error && <p role="alert" className="mt-10 text-sm text-warning">{error}</p>}
    {account === "in" && !error && rows.length === 0 && <div className="mt-10 border-t border-border pt-6 text-sm text-muted-foreground">No account deployments yet. <Link to="/overview" className="text-primary underline">Ask DevStation to prepare a contract</Link> when you are ready.</div>}
    {rows.length > 0 && <div className="mt-8 divide-y divide-border border-t border-border">
      {rows.map((item) => {
        const chain = SUPPORTED_CHAINS.find((candidate) => candidate.id === item.chain_id);
        const explorer = chain?.blockExplorers?.default?.url;
        return <article key={item.id} className="grid gap-4 py-5 sm:grid-cols-[minmax(0,1fr)_auto]">
          <div className="min-w-0">
            <p className="text-sm font-medium">{item.contract_address ? "Contract deployed" : "Deployment"} <span className="ml-2 text-xs font-normal text-muted-foreground">{item.status}</span></p>
            <p className="mt-1 text-xs text-muted-foreground">{chain?.name || `Network ${item.chain_id ?? "unknown"}`} · {new Date(item.created_at).toLocaleDateString()}</p>
            {item.contract_address && <p className="mt-2 break-all font-mono text-xs text-muted-foreground">{item.contract_address}</p>}
          </div>
          <div className="flex flex-wrap items-start gap-3 text-xs">
            {item.project_id && <Link to="/projects/$id" params={{ id: item.project_id }} className="text-primary underline">Project</Link>}
            {explorer && item.tx_hash && <a href={`${explorer}/tx/${item.tx_hash}`} target="_blank" rel="noreferrer" className="text-primary underline">Transaction</a>}
            {item.verification_url && <a href={item.verification_url} target="_blank" rel="noreferrer" className="text-primary underline">Verification</a>}
            {item.tx_hash && <button type="button" onClick={() => void showDetails(item.id)} className="text-primary underline">{openId === item.id ? "Hide details" : "Technical details"}</button>}
          </div>
          {openId === item.id && <div className="min-w-0 border-t border-border pt-4 text-xs sm:col-span-2">
            {detailsError && <p role="alert" className="text-warning">{detailsError}</p>}
            {!details && !detailsError && <p className="text-muted-foreground">Reading the transaction…</p>}
            {details && <div className="space-y-3">
              <p>Status: {details.status} · Block {details.blockNumber} · Gas used {details.gasUsed} · Price {details.gasPrice} wei</p>
              <p className="break-all font-mono">From {details.from}<br />To {details.to || "Contract creation"}<br />Value {details.value} wei</p>
              <h3 className="font-semibold">Transaction logs ({details.logs.length})</h3>
              {details.logs.length === 0 && <p className="text-muted-foreground">This transaction emitted no logs.</p>}
              {details.logs.map((log) => <div key={log.index} className="border-l border-border pl-3">
                <p>{log.event || "Unidentified event"} · <span className="break-all font-mono">{log.address}</span></p>
                {log.args !== undefined && <pre className="overflow-auto whitespace-pre-wrap py-2 font-mono">{JSON.stringify(log.args, null, 2)}</pre>}
                <details className="mt-1 text-muted-foreground"><summary className="cursor-pointer">Raw log</summary><pre className="overflow-auto whitespace-pre-wrap py-2 font-mono">{JSON.stringify({ topics: log.topics, data: log.data }, null, 2)}</pre></details>
              </div>)}
              {!details.abiAvailable && details.logs.length > 0 && <p className="text-muted-foreground">No contract interface was saved for this deployment, so event names are unavailable. Raw logs remain visible.</p>}
            </div>}
          </div>}
        </article>;
      })}
    </div>}
  </main>;
}

export const Route = createFileRoute("/deployments")({ component: DeploymentsPage });
