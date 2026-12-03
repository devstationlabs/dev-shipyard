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

// Said in words as well as by the dot's colour, so the state is not carried by
// colour alone.
const HEALTH_TEXT: Record<Health, string> = {
  ok: "Working",
  low: "Running low",
  exhausted: "Used up today",
  down: "Down",
  off: "Turned off",
};

const DOT: Record<Health, string> = {
  ok: "bg-success",
  low: "bg-warning",
  exhausted: "bg-danger",
  down: "bg-danger",
  off: "bg-meta",
};

function StatusPage() {
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["status"],
    refetchInterval: 60_000,
    queryFn: async () => {
      const res = await fetch("/api/status");
      if (!res.ok) throw new Error(`The status check answered ${res.status}.`);
      return (await res.json()) as StatusReport;
    },
  });
  // A failed refresh keeps showing the last report it got, said as such.
  const failed = Boolean(error);

  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "Status"]}
        title="Status"
        subtitle={
          data
            ? data.ok
              ? "All systems normal"
              : "Some services degraded"
            : failed
              ? "Status unavailable"
              : undefined
        }
        action={
          <button
            onClick={() => void refetch()}
            className="flex items-center gap-1 rounded border border-border px-2.5 py-1 font-mono text-[11px] text-muted-foreground hover:text-foreground"
          >
            <RefreshCw className={cn("h-3 w-3", isFetching && "animate-spin")} aria-hidden />{" "}
            Refresh
          </button>
        }
      />
      <div className="px-5 py-4 sm:px-8 sm:py-6 lg:px-12">
        {failed && (
          <p
            role="alert"
            className="mb-3 rounded border border-danger/40 bg-danger/5 px-4 py-3 text-xs text-danger"
          >
            Could not load the status report{data ? "; showing the last one we got" : ""}.{" "}
            {error?.message} Try Refresh.
          </p>
        )}
        <div className="overflow-hidden rounded border border-border">
          {LABELS.map(([key, label]) => {
            const s = data?.services[key];
            return (
              <div
                key={key}
                className="flex items-center gap-3 border-b border-border px-4 py-3 font-mono text-xs last:border-0"
              >
                <span
                  aria-hidden
                  className={cn("h-2 w-2 shrink-0 rounded-full", s ? DOT[s.health] : "bg-border")}
                />
                <span className="w-28 shrink-0 text-foreground sm:w-36">{label}</span>
                <span className="w-24 shrink-0 text-muted-foreground sm:w-28">
                  {s ? HEALTH_TEXT[s.health] : failed ? "Unknown" : "Checking…"}
                </span>
                <span className="min-w-0 flex-1 truncate text-meta" title={s?.note}>
                  {s?.note ?? ""}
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
          <p className="mt-2 font-mono text-[10.5px] text-meta">
            Checked {new Date(data.checkedAt).toLocaleTimeString()} · daily caps reset 00:00 UTC
          </p>
        )}
      </div>
    </div>
  );
}
