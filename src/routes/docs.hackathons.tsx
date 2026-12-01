import { createFileRoute } from "@tanstack/react-router";
import { Flag } from "lucide-react";
import { Bullets, C, Callout, DocPage, H2, P, Table } from "@/components/docs/primitives";

export const Route = createFileRoute("/docs/hackathons")({
  head: () => ({ meta: [{ title: "Hackathons and bounties · DevStation Docs" }] }),
  component: HackathonDocs,
});

function HackathonDocs() {
  return (
    <DocPage
      title="Hackathons and bounties"
      icon={Flag}
      intro="QIE and partners run hackathons and bounties inside DevStation: builders join, submit what they deployed, judges check entries on chain, and winners are announced and paid in the same place."
    >
      <H2>Builders</H2>
      <Bullets
        items={[
          "Open Hackathons in the sidebar. Join an event to say you are taking part (it costs no gas: you sign once).",
          "After any deploy (Contract Editor, Remix IDE, templates, Projects), choose Submit to a hackathon: the contract is filled in.",
          "An entry carries the contract, a description, and optionally the live app, code and a video. You can edit or withdraw it until the deadline.",
          "Entries are visible to judges straight away and to everyone when submissions close.",
          "Prizes in QUSDC or QIE are paid to the wallet that submitted. USDT prizes are paid by QIE directly.",
        ]}
      />
      <H2>Judges</H2>
      <P>
        Judging shows every entry with checks read from QIE: whether the address is a contract,
        whether its source is verified on QIE&apos;s explorer, whether the team deployed it, and how
        many transactions it has had. Each judge scores 0–10 with a note; the list is ordered by the
        average.
      </P>
      <H2>Organisers</H2>
      <Table
        head={["Step", "How"]}
        rows={[
          [
            "Create",
            "Hackathons → Create event: dates, networks, tracks, prizes, judges. Save as a draft or publish.",
          ],
          ["Judge", "Judge and award, on the event page"],
          [
            "Award",
            "Pick the winning entries; Save keeps them private, Publish shows them once submissions close",
          ],
          [
            "Pay",
            "Pay sends QUSDC (Mainnet) or QIE from your wallet, with DevStation's approval screen; or paste the hash of a payment made elsewhere",
          ],
        ]}
      />
      <Callout>
        A payout is recorded only after DevStation checks it on chain: the transaction succeeded,
        came from your wallet and moved at least the prize to the winner.
      </Callout>
      <P>
        Creating events is limited to organiser wallets set on the server (
        <C>HACKATHON_ORGANISERS</C>, comma-separated). Each event then names its own organisers and
        judges.
      </P>
    </DocPage>
  );
}
