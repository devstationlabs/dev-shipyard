import { createFileRoute } from "@tanstack/react-router";
import { Trophy } from "lucide-react";
import {
  DocPage,
  H2,
  P,
  Bullets,
  Table,
  Callout,
  C,
  ConsoleLink,
} from "@/components/docs/primitives";
import { ACTIVITIES, activityPoints } from "@/lib/leaderboard";

export const Route = createFileRoute("/docs/leaderboard")({
  head: () => ({ meta: [{ title: "Leaderboard & Points · DevStation Docs" }] }),
  component: LeaderboardDocs,
});

// The scoring table is generated from lib/leaderboard.ts, the same table the
// leaderboard ranks with, so this page cannot drift from the real formula.
function LeaderboardDocs() {
  return (
    <DocPage
      title="Leaderboard & Points"
      icon={Trophy}
      intro="How the builder leaderboard ranks people: what earns points, how much, and why. Every figure comes from chain or from DevStation's own records, never from anything a builder types in."
    >
      <H2>The formula</H2>
      <P>
        <C>points = Σ weight × log₂(1 + count)</C>
      </P>
      <P>
        The first of anything earns its full weight, the third earns double, the seventh triple.
        Doing more always helps, but range helps most: a contract, an app, a listing and a sale
        outscore twenty contracts. What other people choose (buying, deploying, tipping) weighs more
        than what a builder does alone, and nothing a builder does to their own listings counts.
      </P>

      <H2>What counts</H2>
      <Table
        head={["Activity", "Weight", "Points at 1 / 3 / 7", "What counts", "Source"]}
        rows={ACTIVITIES.map((a) => [
          a.label,
          String(a.weight),
          [1, 3, 7].map((n) => activityPoints(a.weight, n)).join(" / "),
          a.counts,
          a.source === "chain" ? "On chain" : "DevStation",
        ])}
      />

      <H2>Tiers and ties</H2>
      <Bullets
        items={[
          "Builder from 20 points, Regular from 60, Veteran from 120.",
          "Builders with the same points share a rank.",
          "Wallets that run DevStation itself are left off the ranking.",
          "Builders with a .qie name are shown by it; click anyone to open their public profile.",
        ]}
      />
      <H2>Periods and hackathons</H2>
      <P>
        All time ranks one network with every activity. The 30-day and 7-day boards (and a
        hackathon&apos;s dates, once announced) cover QIE Testnet and Mainnet together and count
        what has a date: contracts recorded, apps published, and sales, deploys and tips by others.
        Listings and clones have no date to place them in a period, so they count only all time.
        Builders and their live apps are also on the{" "}
        <ConsoleLink to="/showcase">showcase</ConsoleLink>.
      </P>

      <Callout>
        If a source cannot be reached (for example DevStation's own app records), the{" "}
        <ConsoleLink to="/leaderboard">leaderboard</ConsoleLink> says which activity is not counted
        right now and ranks on everything else, rather than showing a ranking that silently
        undercounts.
      </Callout>
    </DocPage>
  );
}
