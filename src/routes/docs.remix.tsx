import { createFileRoute } from "@tanstack/react-router";
import { Plug } from "lucide-react";
import { DocPage, H2, P, Bullets, Callout, C, Table } from "@/components/docs/primitives";
import { CONSOLE_ORIGIN } from "@/lib/site-hosts";

export const Route = createFileRoute("/docs/remix")({
  head: () => ({ meta: [{ title: "Remix IDE in DevStation · DevStation Docs" }] }),
  component: RemixDocs,
});

function RemixDocs() {
  const url = `${CONSOLE_ORIGIN}/remix-plugin`;
  return (
    <DocPage
      title="Remix IDE in DevStation"
      icon={Plug}
      intro="The full Remix IDE opens inside DevStation (LaunchKit → Remix IDE), with the DevStation wallet as its wallet: Remix's own Deploy & run deploys and calls on QIE Testnet or Mainnet, and every transaction is approved on DevStation's approval screen."
    >
      <H2>Deploy from Remix with the DevStation wallet</H2>
      <Bullets
        items={[
          "Open LaunchKit → Remix IDE. Pick Testnet or Mainnet and connect a wallet in the bar above Remix (or let Remix ask: DevStation's connect screen opens).",
          "Write and compile in Remix as usual. Remix starts compiling for EVM version shanghai, which QIE runs.",
          "In Deploy & run, set Environment to Browser Extension, then DevStation Wallet. Remix shows your DevStation address and its QIE balance.",
          "Press Deploy, or call a function that writes. DevStation's approval screen opens over Remix with what will happen; approve or reject there.",
          "Reads (view and pure functions) answer straight away, with no approval.",
          "What Remix sent appears in the activity list (the pulse button): status, block, gas used, and links to DevStation's explorer and QIE's. Deployed contracts are added to your Projects.",
          "After a deploy, Remix verifies the source on QIE's explorer by itself (its Contract Verification plugin, set up for QIE). If QIE's explorer has not indexed the contract yet, retry in that plugin, or use Verify in the activity list.",
        ]}
      />

      <H2>What DevStation does for QIE</H2>
      <Table
        head={["In Remix", "DevStation"]}
        rows={[
          ["Networks", "QIE Testnet (1983) and QIE Mainnet (1990) only, shown by their names"],
          [
            "Switching network",
            "Switches DevStation too, so both agree; a move onto Mainnet is asked about first",
          ],
          [
            "Signing",
            "One request at a time, on DevStation's approval screen, marked as requested by Remix IDE",
          ],
          ["DevStation sign-in messages", "Refused: only DevStation itself can ask for those"],
          [
            "Gas limit",
            "Pads QIE's estimate, which is too low for storage writes; only gas used is paid",
          ],
          ["No test QIE", "Stops the send before approval and says how to get some"],
          [
            "Calls to your contracts",
            "The approval screen names the function when it can (checked against its selector)",
          ],
          ["Verification", "Remix's verifier is pointed at QIE's Blockscout explorers"],
          [
            "EVM version",
            "shanghai: QIE has no MCOPY, so newer targets deploy but fail when called",
          ],
        ]}
      />

      <Callout>
        Remix runs on DevStation&apos;s own Remix address, <C>ide.devstation.online</C>, a different
        origin from the console that has never served it, so none of Remix&apos;s code can reach the
        wallet. It only asks; the console answers, and nothing is signed without your approval on
        DevStation&apos;s screen.
      </Callout>

      <H2>Using Remix elsewhere</H2>
      <P>
        On Remix&apos;s own site, add the QIE panel instead: Plugin manager → Connect to an external
        plugin, name <C>qie</C>, URL <C>{url}</C>, Iframe, Side panel. It deploys what Remix
        compiled to QIE and verifies the source on QIE&apos;s explorer.
      </P>
    </DocPage>
  );
}
