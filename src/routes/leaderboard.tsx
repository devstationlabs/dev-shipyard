import { createFileRoute, Link } from "@tanstack/react-router";
import { ComingSoon } from "@/components/shared/ComingSoon";
import { isComingSoon } from "@/lib/coming-soon";
import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";
import { Trophy, Users } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { getLeaderboard } from "@/lib/api/profile.functions";
import { useNetworkPref } from "@/lib/active-chain";
import { chainConfig } from "@/lib/chains";
import { ACTIVITIES, activityPoints } from "@/lib/leaderboard";
import { docsHref } from "@/lib/site-hosts";
import { TIER_LABEL } from "@/lib/reputation";
import { BuilderName } from "@/components/builder/BuilderName";
import { z } from "zod";
import { cn } from "@/lib/utils";
import { CURRENT_HACKATHON, hackathonAnnounced, type Period } from "@/lib/hackathons";
import { Loading } from "@/components/shared/Loading";

// The builder leaderboard: contracts, apps, listings, sales, deploys, tips and
// clones, scored by one published formula (src/lib/leaderboard.ts).
//
// Nobody can type their way up it. Contracts, listings, sales, deploys and tips
// are read from chain; published apps and clones are DevStation's own records,
// and clones count each person once a day. The formula is on the page, so a
// rank can always be checked by hand.

export const Route = createFileRoute("/leaderboard")({
  validateSearch: z.object({ period: z.enum(["all", "30d", "7d", "hackathon"]).optional() }),
  // Gated on the shared map, never on a flag local to this file: the
  // sidebar badge reads the same entry, so the two cannot disagree.
  // LeaderboardPage stays referenced, so removing the map entry is all it takes
  // to bring the page back.
  component: () =>
    isComingSoon("/leaderboard") ? <ComingSoon path="/leaderboard" /> : <LeaderboardPage />,
});

function LeaderboardPage() {
  const chainId = useNetworkPref((s) => s.preferredChainId);
  const { address } = useAccount();
  const chain = chainConfig(chainId);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const period: Period = search.period ?? "all";
  const periods: Array<[Period, string]> = [
    ["all", "All time"],
    ["30d", "30 days"],
    ["7d", "7 days"],
    ...(hackathonAnnounced() ? [["hackathon", CURRENT_HACKATHON.name] as [Period, string]] : []),
  ];

  const { data, isLoading } = useQuery({
    queryKey: ["leaderboard", chainId, period],
    queryFn: () => getLeaderboard({ data: { chainId, limit: 50, period } }),
    // Several sources are read for every board; refetching constantly costs
    // them far more than the freshness is worth.
    staleTime: 60_000,
  });

  const entries = data?.available ? data.entries : [];
  const missing = data?.available ? data.missing : [];
  const windowed = data?.available ? data.period : undefined;
  const columns = windowed ? ACTIVITIES.filter((a) => windowed.counts.includes(a.key)) : ACTIVITIES;

  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "Leaderboard"]}
        title="Leaderboard"
        subtitle={period === "all" ? chain.name : "QIE Testnet + Mainnet"}
      />
      <div className="space-y-6 px-5 py-4 sm:px-8 sm:py-6 lg:px-12">
        <div className="flex flex-wrap items-center gap-1 font-mono text-[11px]">
          {periods.map(([p, label]) => (
            <button
              key={p}
              onClick={() =>
                void navigate({ search: { period: p === "all" ? undefined : p }, replace: true })
              }
              className={cn(
                "rounded px-2.5 py-1",
                period === p
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
          {windowed && (
            <span
              className="ml-2 text-meta"
              title="Listings and clones have no date, so a period counts contracts, apps, sales, deploys and tips."
            >
              Dated activity only
            </span>
          )}
        </div>
        {isLoading ? (
          <Loading label="Reading the chain" />
        ) : !data?.available ? (
          <div className="rounded border border-dashed border-border p-12 text-center">
            <Users className="mx-auto h-6 w-6 text-meta" />
            <p className="mt-3 font-mono text-xs text-muted-foreground">
              Rankings unavailable. Try again shortly.
            </p>
          </div>
        ) : entries.length === 0 ? (
          <div className="rounded border border-dashed border-border p-12 text-center">
            <Trophy className="mx-auto h-6 w-6 text-meta" />
            <p className="mt-3 font-mono text-xs text-muted-foreground">
              {period === "all" ? `No builders on ${chain.name} yet` : "No activity in this period"}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded border border-border">
            <table className="w-full min-w-[640px] text-left font-mono text-xs">
              <thead className="border-b border-border bg-surface-2 text-meta">
                <tr>
                  <th className="px-3 py-2 font-normal">#</th>
                  <th className="px-3 py-2 font-normal">Builder</th>
                  <th className="px-3 py-2 font-normal">Tier</th>
                  <th className="px-3 py-2 text-right font-normal text-foreground">Points</th>
                  {columns.map((a) => (
                    <th key={a.key} className="px-3 py-2 text-right font-normal" title={a.counts}>
                      {a.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {entries.map((e) => {
                  const isYou = !!address && e.address === address.toLowerCase();
                  return (
                    <tr
                      key={e.address}
                      className={`border-b border-border last:border-0 ${
                        isYou ? "bg-surface-2" : ""
                      }`}
                    >
                      <td className="px-3 py-2 text-meta">{e.rank}</td>
                      <td className="px-3 py-2">
                        <Link
                          to="/dev/$address"
                          params={{ address: e.address }}
                          className="text-foreground hover:underline"
                        >
                          <BuilderName address={e.address} link={false} avatar />
                        </Link>
                        {isYou && <span className="ml-2 text-[10.5px] text-meta">you</span>}
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{TIER_LABEL[e.tier]}</td>
                      <td className="px-3 py-2 text-right font-bold text-foreground">{e.points}</td>
                      {columns.map((a) => {
                        const count = e.counts[a.key];
                        return (
                          <td
                            key={a.key}
                            className={`px-3 py-2 text-right ${
                              count > 0 ? "text-foreground" : "text-meta"
                            }`}
                            title={
                              count > 0
                                ? `${count} × ${a.label.toLowerCase()} = ${Math.round(
                                    activityPoints(a.weight, count),
                                  )} points`
                                : undefined
                            }
                          >
                            {count > 0 ? count : "·"}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {data?.available && missing.length > 0 && (
          <p
            className="font-mono text-[11px] text-meta"
            title="These sources did not answer; ranks use everything else"
          >
            Missing:{" "}
            {missing.map((key) => ACTIVITIES.find((a) => a.key === key)?.label ?? key).join(", ")}
          </p>
        )}

        <a
          href={docsHref("/docs/leaderboard")}
          className="inline-block font-mono text-[11px] text-primary hover:underline"
        >
          How points work
        </a>
      </div>
    </div>
  );
}
