import { createFileRoute } from "@tanstack/react-router";
import { Flag } from "lucide-react";
import { Bullets, C, Callout, DocPage, H2, H3, P, Table } from "@/components/docs/primitives";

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
          "After a deploy (Contract Editor, LaunchKit templates, Remix IDE, the QIE plugin in Remix, the AI agent, or Projects), choose Submit to a hackathon: the contract and network are filled in, and the name, description and live app when that screen knows them. Review them before you send.",
          "An entry carries the contract, a description, and optionally the live app, code and a video. You can edit or withdraw it until the deadline. Editing an entry clears the judges' scores so far, since they scored what they saw.",
          "Entries are visible to judges straight away, and to everyone once the organisers make the builds public.",
          "Prizes in QUSDC or QIE are paid to the entrant's wallet, on the network shown with each prize. USDT prizes are paid by QIE directly.",
          "Each event has a limit on entries; registration closes when it is reached.",
          "Being signed in is not being registered: register for each event within its registration window (from publication until the registration close the organisers set, or the submission deadline when they set none). Only registered builders, and teammates who accepted an invitation in time, can submit; once registration closes, those who registered keep submitting and editing until the deadline.",
          "Standing teams (Your teams, in the account menu) keep the people you build with together: register for an event as one of your teams and its members are invited to your event team. Each still accepts on the event page.",
        ]}
      />
      <H2>Teams</H2>
      <Bullets
        items={[
          "The entrant invites teammates by wallet, on the event page or with the entry.",
          "Each teammate accepts the invitation on the event page while signed in as that wallet. Only teammates who accepted count: in the entry, and when judges check who deployed the contract.",
          "Someone on a team does not enter separately; the entrant submits for the team. A teammate can leave while registration is open.",
          "Removing an invitation removes that teammate.",
        ]}
      />
      <H2>Bounties</H2>
      <P>
        A bounty&apos;s claims are reviewed in the order they were first submitted, and the first
        valid claim wins: a later claim cannot be accepted while an earlier one waits for review,
        and once one is accepted new claims are refused. An organiser can let a bounty pay more than
        one accepted claim. Only accepted claims can be named winners, and a bounty can be awarded
        as soon as a claim is accepted. Editing a claim puts it back to pending.
      </P>
      <H2>Judges</H2>
      <P>
        Judging shows every entry with checks read from QIE: whether the address is a contract,
        whether its source is verified on QIE&apos;s explorer, whether the entrant or an accepted
        teammate deployed it, and how many transactions it has had. Checks load one entry at a time
        and are kept; a check the explorer could not answer shows as unknown and is asked again next
        time. Each judge scores 0–10 with a note; the list is ordered by the average.
      </P>
      <H2>Organisers</H2>
      <Table
        head={["Step", "How"]}
        rows={[
          [
            "Create",
            "Hackathons → Create event: dates (typed in your time zone, shown to everyone in theirs), networks, tracks, prizes with the network each is paid on, judges, the entry limit. Save as a draft or publish.",
          ],
          [
            "Edit",
            "Once there are entries, the event cannot go back to a draft, change kind, drop a network or track an entry uses, or open later. Once the deadline has passed it cannot reopen.",
          ],
          ["Judge", "Judge and award, on the event page"],
          [
            "Award",
            "Pick the winning entry for each prize; amounts, currency and network come from the prize. Save keeps them private; Publish shows them once submissions close (bounties: once a claim is accepted).",
          ],
          [
            "Pay",
            "After publishing: Pay sends the prize from your wallet on the prize's network, with DevStation's approval screen; or paste the hash of a payment made elsewhere. A payment that was sent but not recorded stays on the page with its hash until it is.",
          ],
        ]}
      />
      <Callout>
        A payout is recorded only after DevStation checks it on chain, on the prize&apos;s network:
        the transaction succeeded, came from your signed-in wallet, was mined after the winners were
        published, and moved at least the prize to the winner. One transaction can back only one
        prize, across every event.
      </Callout>
      <P>
        DevStation never sends a prize by itself and makes no automatic payouts: every payment is
        made by an organiser, from their own wallet or elsewhere, and only recorded here.
      </P>
      <H3>QIE Hackathon 4: prizes to a KYC-verified QIE ID</H3>
      <P>
        QIE Hackathon 4 runs from 15 January 2027 to 15 July 2027 and is entered on DevStation
        Hackathons: add your published project to its builds. The official prize pool is 25,000
        QUSDC, paid by QIE only to a QIE ID (<C>yourname.qie</C>) whose owner has completed KYC with
        QIE. Prizes are not paid in QIE, the native coin of QIE Blockchain. The payout field accepts
        nothing else, a wallet address included. 50% of each prize is paid on or shortly after the
        winner announcement (on or before 5 August 2027); the remaining 50% is paid once the project
        shows further traction and a clear intent to scale. Every prize is subject to a hard gate of
        at least 100 real active users.
      </P>
      <P>
        The QIE ID is checked with QIE&apos;s public verification service (
        <C>sdk-live.qie.digital/api/v1/domains/public/verified/&lt;name&gt;</C>), and the name must
        resolve on QIE Mainnet to the same wallet QIE&apos;s record names. It is checked when it is
        given and again before a build can be marked a winner; a winner&apos;s QIE ID is then fixed.
        Only the build&apos;s team and DevStation&apos;s hackathon admins see it.
      </P>
      <P>
        Creating events is limited to organiser wallets set on the server (
        <C>HACKATHON_ORGANISERS</C>, comma-separated). Each event then names its own organisers and
        judges.
      </P>
    </DocPage>
  );
}
