import { createFileRoute } from "@tanstack/react-router";
import { Plug } from "lucide-react";
import { DocPage, H2, P, Bullets, Callout, C, Table } from "@/components/docs/primitives";
import { CONSOLE_ORIGIN } from "@/lib/site-hosts";

export const Route = createFileRoute("/docs/remix")({
  head: () => ({ meta: [{ title: "QIE for Remix · DevStation Docs" }] }),
  component: RemixDocs,
});

function RemixDocs() {
  const url = `${CONSOLE_ORIGIN}/remix-plugin`;
  return (
    <DocPage
      title="QIE for Remix"
      icon={Plug}
      intro="Remix IDE runs inside DevStation (LaunchKit → Remix IDE), with a QIE panel that deploys what you compile to QIE Testnet or Mainnet and verifies its source on QIE's explorer."
    >
      <H2>Add the QIE panel (once)</H2>
      <Bullets
        items={[
          "Open Remix IDE in DevStation (LaunchKit → Remix IDE) and go to Remix's Plugin manager.",
          "Choose Connect to an external plugin.",
          `Plugin name: qie. Display name: QIE. URL: ${url}`,
          "Type: Iframe. Location: Side panel. Then OK.",
        ]}
      />

      <H2>Use it</H2>
      <Bullets
        items={[
          "Compile in Remix as usual. The plugin lists every contract with bytecode, the one you compiled first.",
          "Pick Testnet or Mainnet and connect a wallet: MetaMask, QIE Wallet, or DevStation's instant test wallet with free test QIE.",
          "Fill in the constructor arguments and press Deploy. Every transaction shows on a review screen first.",
          "The source is verified on QIE's explorer automatically, from the exact compiler settings Remix used.",
          "Links open the contract in DevStation's explorer and on QIE's. Progress is written to Remix's terminal.",
        ]}
      />

      <H2>What it uses</H2>
      <Table
        head={["From Remix", "Why"]}
        rows={[
          [
            "solidity: getCompilationResult, compilationFinished",
            "The compiled contracts and their sources",
          ],
          ["theme: currentTheme, themeChanged", "Matching Remix's light or dark theme"],
          ["terminal: log", "Writing deploy and verification progress"],
        ]}
      />
      <Callout>
        The plugin page can only be framed by Remix&apos;s own sites, and only answers messages from
        them. Nothing it does reaches your Remix files beyond reading what was compiled.
      </Callout>
      <P>
        The plugin&apos;s profile for Remix&apos;s plugin directory is at{" "}
        <C>{`${CONSOLE_ORIGIN}/remix/profile.json`}</C>.
      </P>
    </DocPage>
  );
}
