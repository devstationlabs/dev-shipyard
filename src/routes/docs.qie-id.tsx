import { createFileRoute } from "@tanstack/react-router";
import { Fingerprint } from "lucide-react";
import {
  DocPage,
  H2,
  P,
  Bullets,
  Steps,
  Table,
  Callout,
  C,
  ExternalLink,
  DocLink,
} from "@/components/docs/primitives";

export const Route = createFileRoute("/docs/qie-id")({
  head: () => ({ meta: [{ title: "QIE ID · DevStation Docs" }] }),
  component: QieIdDocs,
});

function QieIdDocs() {
  return (
    <DocPage
      title="QIE ID"
      icon={Fingerprint}
      intro="QIE ID gives a wallet a readable .qie name. DevStation shows a builder by their name wherever it can, and only when the chain says the wallet owns it right now."
    >
      <H2>Get a name</H2>
      <Steps
        steps={[
          {
            title: "Register it",
            body: (
              <P>
                Go to{" "}
                <ExternalLink href="https://domains.qie.digital/">domains.qie.digital</ExternalLink>
                , connect the wallet you build with, register a name on QIE Mainnet and set it as
                your default.
              </P>
            ),
          },
          {
            title: "Open DevStation",
            body: (
              <P>
                Connect the same wallet. Your name appears on your dashboard, your public profile
                and the leaderboard. There is nothing to link or confirm.
              </P>
            ),
          },
        ]}
      />

      <H2>How DevStation reads it</H2>
      <P>
        DevStation resolves names the way QIE documents it, straight from the QIE ID contracts on
        QIE Mainnet, with no API key:
      </P>
      <Steps
        steps={[
          {
            title: "Your default name",
            body: (
              <P>
                The name you chose as your default in QIE Wallet or on id.qie.digital, free or paid.
              </P>
            ),
          },
          {
            title: "Otherwise, your free name",
            body: <P>The free QIE ID the wallet holds, shown with a FREE tag.</P>,
          },
          {
            title: "Checked both ways",
            body: (
              <P>
                A name is shown only after it resolves back to the same wallet through QIE&apos;s
                record stores. A name that points somewhere else, or has expired, is never shown.
              </P>
            ),
          },
        ]}
      />
      <Bullets
        items={[
          "Change your default name and DevStation follows within about 15 minutes.",
          "Names are always read from QIE Mainnet, whichever network is selected: QIE ID is not deployed on testnet.",
          "Your profile lists every name the wallet holds, with the total.",
        ]}
      />

      <H2>Where names appear</H2>
      <Table
        head={["Place", "What you see"]}
        rows={[
          ["Builder dashboard", "Your names, and the one used as your display name."],
          ["Public profile", "The name as the page title, instead of the address."],
          ["Leaderboard", "Builders shown by name."],
          [
            "Achievements",
            <>
              Holding a name earns <C>Named</C>.
            </>,
          ],
        ]}
      />

      <H2>Gate a contract on QIE ID</H2>
      <P>
        The built-in <C>QieIdGatedAllowlist</C> template lets only wallets that hold a QIE ID claim
        from it. Deploy it from <DocLink to="/docs/launchkit">Deploy a Contract</DocLink>, passing
        the QIE ID contract as the gate token.
      </P>

      <Table
        head={["Contract", "Address (QIE Mainnet)"]}
        rows={[
          ["QIE ID (ERC-721)", "0x9aab56e7727af53A3131985BFB16d845319b7bdc"],
          ["Default name: resolve(address)", "0x76ec8ed377cC0d36D1B48027ac7892Ec6799171E"],
          ["Wallet registry: userDomain(address)", "0x1D69d75AD7b77b91C3760F84faC52E651710f62e"],
          ["Record store, free IDs (proxy)", "0x8777d01d509D0eA71FB38F88F79867da558d5018"],
          ["Record store, paid IDs (proxy)", "0xCFBcBCA93c607590b211c81C7DBcdbd7eD6CC6ED"],
        ]}
      />

      <Callout>
        QIE ID is a name, not a score. Reputation in DevStation, such as tiers and achievements, is
        DevStation&apos;s own and comes only from what a wallet did on chain.
      </Callout>
    </DocPage>
  );
}
