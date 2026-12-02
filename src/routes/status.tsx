import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { cn } from "@/lib/utils";

// DevStation's shared services at a glance: the same report an uptime monitor
// reads from /api/status?strict=1.

export const Route = createFileRoute("/status")({
  head: () => ({ meta: [{ title: "Status: DevStation" }] }),
  component: StatusPage,
});

type Health = "ok" | "low" | "exhausted" | "down" | "off";
interface ServiceStatus {
  health: Health;
  note: string;
  used?: number;
  cap?: number;
  balance?: string;
}
interface StatusReport {
  ok: boolean;
  checkedAt: number;
  services: Record<string, ServiceStatus>;
}

const LABELS: Array<[string, string]> = [
  ["ai", "AI"],
  ["drip", "Test QIE drip"],
  ["sponsor", "Gas sponsorship"],
  ["publish", "App publishing"],
  ["testnet", "QIE Testnet"],
  ["mainnet", "QIE Mainnet"],
  ["records", "Usage records"],
];

const DOT: Record<Health, string> = {
  ok: "bg-success",
  low: "bg-warning",
  exhausted: "bg-danger",
  down: "bg-danger",
  off: "bg-meta",
};

function StatusPage() {
  const { data, isFetching, refetch } = useQuery({
    queryKey: ["status"],
    refetchInterval: 60_000,
    queryFn: async () => (await (await fetch("/api/status")).json()) as StatusReport,
  });

  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "Status"]}
        title="Status"
        subtitle={data ? (data.ok ? "All systems normal" : "Some services degraded") : undefined}
        action={
          <button
            onClick={() => void refetch()}
            className="flex items-center gap-1 rounded border border-border px-2.5 py-1 font-mono text-[10.5px] text-muted-foreground hover:text-foreground"
          >
            <RefreshCw className={cn("h-3 w-3", isFetching && "animate-spin")} /> Refresh
          </button>
        }
      />
      <div className="px-5 py-4 sm:px-8 sm:py-6 lg:px-12">
        <div className="overflow-hidden rounded border border-border">
          {LABELS.map(([key, label]) => {
            const s = data?.services[key];
            return (
              <div
                key={key}
                className="flex items-center gap-3 border-b border-border px-4 py-3 font-mono text-xs last:border-0"
              >
                <span
                  className={cn("h-2 w-2 shrink-0 rounded-full", s ? DOT[s.health] : "bg-border")}
                />
                <span className="w-36 shrink-0 text-foreground">{label}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {s?.note ?? "…"}
                </span>
                {s?.balance && <span className="hidden text-meta sm:inline">{s.balance}</span>}
                {s?.cap !== undefined && (
                  <span
                    className="w-24 text-right text-meta"
                    title="Used today / daily capacity (UTC)"
                  >
                    {s.used ?? 0} / {s.cap}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {data && (
          <p className="mt-2 font-mono text-[10px] text-meta">
            Checked {new Date(data.checkedAt).toLocaleTimeString()} · daily caps reset 00:00 UTC
          </p>
        )}
      </div>
    </div>
  );
}
