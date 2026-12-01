import { createFileRoute } from "@tanstack/react-router";
import { Home } from "lucide-react";
import {
  DocPage,
  H2,
  H3,
  P,
  Bullets,
  Table,
  Callout,
  ConsoleLink,
  DocLink,
} from "@/components/docs/primitives";

export const Route = createFileRoute("/docs/console")({
  head: () => ({ meta: [{ title: "Overview & Settings · DevStation Docs" }] }),
  component: ConsoleDocs,
});

function ConsoleDocs() {
  return (
    <DocPage
      title="Overview & Settings"
      icon={Home}
      intro="Where the console opens, the pages that show the state of DevStation as a whole, and the settings that shape the console."
    >
      <H2>Start screen and the two views</H2>
      <P>
        A first visit opens the <ConsoleLink to="/start">start screen</ConsoleLink>: one question,
        &quot;What do you want to do?&quot;, a one-click wallet, free test QIE on request, three
        starters (a token, an NFT collection, a membership pass) that open the deploy form already
        filled in, a guide, Roots for building an app from an idea, and the contract editor.
      </P>
      <Table
        head={["View", "Sidebar", "Opens on"]}
        rows={[
          ["Guided", "Start, Build, My projects, Earn, Docs", "The start screen"],
          ["Full console", "Every tool: explorer, Routebook, marketplace and more", "The overview"],
        ]}
      />
      <P>
        Switch with the button at the bottom of the sidebar; the choice is remembered in this
        browser. Someone who already used DevStation in this browser starts in the full console.
      </P>

      <H2>Overview</H2>
      <P>
        The <ConsoleLink to="/overview">overview</ConsoleLink> is the full console&apos;s front
        page. It reads everything before showing it, so a number is either real or clearly marked as
        unavailable, never a placeholder.
      </P>
      <Bullets
        items={[
          "Ecosystem totals: contracts deployed and builders, combined across every network, with the per-network breakdown.",
          "Network health for every supported chain: whether it is reachable, the latest block and gas price.",
          "The latest deployments made through DevStation, on every network.",
          "Your own work when a wallet is connected: your deployments, where they are recorded, and shortcuts to what you do most.",
          "Quick actions: deploy a template, open the editor, start the Coding Agent, or decode a transaction hash.",
        ]}
      />
      <Callout>
        If one network cannot be reached, the totals from the others are still shown and the page
        says which network is missing, rather than silently reporting a smaller number.
      </Callout>

      <H2>Leaderboard</H2>
      <P>
        The <ConsoleLink to="/leaderboard">leaderboard</ConsoleLink> ranks builders on QIE Mainnet
        by everything they build with DevStation: contracts, apps, listings, sales, deploys, tips
        and clones. Builders with a .qie name are shown by it; click anyone to open their public
        profile. How the points are worked out is on{" "}
        <DocLink to="/docs/leaderboard">Leaderboard &amp; Points</DocLink>.
      </P>

      <H2>Settings</H2>
      <Table
        head={["Section", "What it controls"]}
        rows={[
          [
            "Wallet & Profile",
            "Your connected wallet, and how long a DevStation wallet stays unlocked.",
          ],
          ["Network Configuration", "The active network, and the RPC and explorer it uses."],
          [
            "Contract Label Registry",
            "Whether contracts you deploy are labelled in the onchain registry automatically.",
          ],
          ["Display Preferences", "Address format and theme."],
          ["Clear Data", "Remove what DevStation keeps in this browser."],
        ]}
      />
      <H3>AI provider keys</H3>
      <P>
        Keys for Code with AI and the Coding Agent are set in the AI settings panel on the{" "}
        <ConsoleLink to="/launchkit/ai">Code with AI</ConsoleLink> page. See the Code with AI page
        of these docs for the providers and how keys are stored.
      </P>
    </DocPage>
  );
}
