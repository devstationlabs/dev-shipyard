import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Rocket, Trophy } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { BuilderName } from "@/components/builder/BuilderName";
import { getLeaderboard } from "@/lib/api/profile.functions";
import { qieMainnet, qieTestnet } from "@/lib/chains";
import { rankBuilders, type ActivityCounts } from "@/lib/leaderboard";
import { TIER_LABEL } from "@/lib/reputation";

// What has been built with DevStation: live apps their builders chose to show
// (records/apps.server), and the builders themselves, ranked across both QIE
// networks by the leaderboard's own formula.

export const Route = createFileRoute("/showcase")({
  head: () => ({ meta: [{ title: "Showcase: DevStation" }] }),
  component: ShowcasePage,
});

interface ShowcaseApp {
  siteId: string;
  url: string;
  name: string;
  owner: string;
  tagline?: string;
  updatedAt: number;
}

function ShowcasePage() {
  const apps = useQuery({
    queryKey: ["showcase-apps"],
    staleTime: 60_000,
    queryFn: async () => {
      const res = await fetch("/api/showcase");
      const body = (await res.json().catch(() => null)) as { apps?: ShowcaseApp[] } | null;
      return res.ok ? (body?.apps ?? []) : null;
    },
  });

  const builders = useQuery({
    queryKey: ["showcase-builders"],
    staleTime: 60_000,
    queryFn: async () => {
      // Both networks' boards, added up and ranked again with the same formula.
      const boards = await Promise.all(
        [qieTestnet.id, qieMainnet.id].map((chainId) =>
          getLeaderboard({ data: { chainId, limit: 100 } }).catch(() => null),
        ),
      );
      const sum: Record<string, Partial<ActivityCounts>> = {};
      for (const b of boards) {
        if (!b?.available) continue;
        for (const e of b.entries) {
          const cur = (sum[e.address] ??= {});
          for (const [k, v] of Object.entries(e.counts) as Array<[keyof ActivityCounts, number]>) {
            // Apps and clones are DevStation's records, the same on both
            // boards: taken once. The rest is per network: added.
            cur[k] = k === "apps" || k === "clones" ? Math.max(cur[k] ?? 0, v) : (cur[k] ?? 0) + v;
          }
        }
      }
      return rankBuilders(sum, 12);
    },
  });

  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "Showcase"]}
        title="Showcase"
        subtitle="Built on QIE"
      />
      <div className="space-y-10 px-5 py-4 sm:px-8 sm:py-6 lg:px-12">
        <section>
          <h2 className="mb-3 font-mono text-xs uppercase tracking-wider text-meta">Live apps</h2>
          {apps.isLoading ? (
            <p className="font-mono text-xs text-meta">Loading…</p>
          ) : !apps.data || apps.data.length === 0 ? (
            <div className="rounded border border-dashed border-border p-8 text-center">
              <Rocket className="mx-auto h-5 w-5 text-meta" />
              <p className="mt-2 font-mono text-xs text-muted-foreground">No apps shown yet</p>
              <Link
                to="/launchkit/apps"
                className="mt-3 inline-block font-mono text-[10.5px] text-primary hover:underline"
              >
                Show yours →
              </Link>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {apps.data.map((a) => (
                <a
                  key={a.siteId}
                  href={a.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex flex-col rounded border border-border bg-surface p-4 transition hover:border-primary/50"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-sm font-semibold text-foreground">
                      {a.name}
                    </span>
                    <ExternalLink className="h-3.5 w-3.5 shrink-0 text-meta group-hover:text-primary" />
                  </span>
                  {a.tagline && (
                    <span className="mt-1 truncate text-xs text-muted-foreground" title={a.tagline}>
                      {a.tagline}
                    </span>
                  )}
                  <span className="mt-3 flex items-center justify-between gap-2 font-mono text-[10.5px] text-meta">
                    <BuilderName address={a.owner} link={false} />
                    <span className="truncate">{new URL(a.url).host}</span>
                  </span>
                </a>
              ))}
            </div>
          )}
        </section>

        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-mono text-xs uppercase tracking-wider text-meta">Builders</h2>
            <Link
              to="/leaderboard"
              className="font-mono text-[10.5px] text-primary hover:underline"
            >
              Leaderboard →
            </Link>
          </div>
          {builders.isLoading ? (
            <p className="font-mono text-xs text-meta">Loading…</p>
          ) : !builders.data || builders.data.length === 0 ? (
            <div className="rounded border border-dashed border-border p-8 text-center">
              <Trophy className="mx-auto h-5 w-5 text-meta" />
              <p className="mt-2 font-mono text-xs text-muted-foreground">No builders yet</p>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {builders.data.map((b) => {
                const made = [
                  b.counts.contracts && `${b.counts.contracts} contracts`,
                  b.counts.apps && `${b.counts.apps} apps`,
                  b.counts.listings && `${b.counts.listings} listings`,
                ].filter(Boolean);
                return (
                  <Link
                    key={b.address}
                    to="/dev/$address"
                    params={{ address: b.address }}
                    className="rounded border border-border bg-surface p-4 transition hover:border-primary/50"
                  >
                    <span className="flex items-center justify-between gap-2 font-mono text-xs">
                      <BuilderName address={b.address} link={false} avatar />
                      <span className="text-meta">#{b.rank}</span>
                    </span>
                    <span className="mt-2 block font-mono text-[10.5px] text-muted-foreground">
                      {TIER_LABEL[b.tier]} · {b.points} pts
                    </span>
                    {made.length > 0 && (
                      <span className="mt-1 block truncate font-mono text-[10.5px] text-meta">
                        {made.join(" · ")}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
