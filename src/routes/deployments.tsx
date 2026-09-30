import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { browserAccount } from "@/lib/account/browser";
import { SUPPORTED_CHAINS } from "@/lib/chains";

type Deployment = {
  id: string; project_id: string | null; chain_id: number | null;
  environment: string; kind: string; status: string;
  contract_address: string | null; tx_hash: string | null;
  verification_url: string | null; created_at: string;
};

function DeploymentsPage() {
  const [account, setAccount] = useState<"checking" | "in" | "out">("checking");
  const [rows, setRows] = useState<Deployment[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const client = browserAccount();
    if (!client) { setAccount("out"); return; }
    void client.auth.getUser().then(async ({ data }) => {
      if (!active) return;
      if (!data.user) { setAccount("out"); return; }
      setAccount("in");
      const response = await fetch("/api/deployments").catch(() => null);
      if (!active) return;
      if (!response?.ok) { setError("Deployment history could not be loaded."); return; }
      setRows((await response.json() as { deployments: Deployment[] }).deployments || []);
    });
    return () => { active = false; };
  }, []);

  return <main className="mx-auto max-w-5xl px-5 py-10 sm:px-8">
    <p className="font-mono text-xs uppercase tracking-widest text-primary">Your work</p>
    <h1 className="mt-2 text-3xl font-semibold tracking-tight">Deployments</h1>
    <p className="mt-2 text-sm text-muted-foreground">Contracts confirmed from a wallet linked to your DevStation account.</p>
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
          </div>
        </article>;
      })}
    </div>}
  </main>;
}

export const Route = createFileRoute("/deployments")({ component: DeploymentsPage });
