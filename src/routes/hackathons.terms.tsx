import { Link, createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/hackathons/terms")({
  head: () => ({ meta: [{ title: "Terms and privacy · DevStation Hackathons" }] }),
  component: Terms,
});

function Terms() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 text-sm leading-relaxed text-foreground sm:px-6">
      <h1 className="text-2xl font-bold">Terms and privacy</h1>
      <p className="mt-2 text-muted-foreground">
        DevStation Hackathons, hackathon.devstation.online
      </p>

      <h2 className="mt-8 text-lg font-semibold">Your account</h2>
      <p className="mt-2">
        You register with your name, an email address and a password. We send a code to confirm the
        address and to reset the password. Keep your password to yourself; you are responsible for
        what is done with your account.
      </p>

      <h2 className="mt-6 text-lg font-semibold">What we keep</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        <li>Your name, email address and the profile details you add.</li>
        <li>
          Your password only as a salted scrypt hash: nobody, including DevStation, can read it.
        </li>
        <li>
          A wallet address, if you link one, so prizes can be paid to it and deploys credited to it.
          DevStation never holds your keys.
        </li>
        <li>What you submit to hackathons: project details, links, contract addresses, team.</li>
      </ul>
      <p className="mt-2">
        Your email address is never shown to other people. Your name, profile, linked wallet and
        public projects are shown on your profile. Emails are sent through Resend; data is stored
        with Netlify.
      </p>

      <h2 className="mt-6 text-lg font-semibold">Hackathons</h2>
      <p className="mt-2">
        Each hackathon's organiser sets its rules, judging and prizes and is responsible for paying
        them. DevStation never sends prizes and makes no automatic payouts. Hackathons listed from
        another platform (marked with their organiser) are run by that organiser on their own site:
        register and submit there, under their terms.
      </p>
      <p className="mt-2">
        QIE Hackathon 4 is run by QIE Blockchain and entered here. Its prizes are paid in QUSDC by
        QIE only to a QIE ID (.qie) whose owner has completed KYC with QIE. Prizes are not paid in
        QIE, the native coin of QIE Blockchain. When you add a project to it, the QIE ID you give is
        sent to QIE's public verification service to check its KYC status and is resolved on QIE
        Mainnet; DevStation stores the QIE ID, the wallet it resolves to and when it was checked,
        and shows them only to your team and DevStation's hackathon admins.
      </p>
      <p className="mt-2">
        Submit only work you and your team made and have the right to share. Organisers may
        disqualify entries that break their rules.
      </p>

      <h2 className="mt-6 text-lg font-semibold">Deleting your data</h2>
      <p className="mt-2">
        You can delete your account yourself: sign in, open{" "}
        <Link to="/hackathons/account" className="text-primary hover:underline">
          Account
        </Link>{" "}
        and use Delete account, with your password. It can't be undone. You are signed out
        everywhere, and you can sign up again with the same email later, as a new account.
      </p>
      <p className="mt-2">Deleting your account removes:</p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        <li>Your profile, email address, password, linked wallet and sign-in sessions.</li>
        <li>
          Projects you own, with their screenshots and their builds in featured hackathons. You
          leave the teams of other people's projects, and invitations to you are dropped.
        </li>
        <li>
          Every image you uploaded (screenshots, images in descriptions, team logos, and images you
          uploaded but never saved), wherever it is shown.
        </li>
        <li>
          Your hackathon entries, where the event would still let you withdraw. Teams you own are
          deleted and you leave the ones you are on.
        </li>
        <li>Your notifications, and any application you made to host hackathons.</li>
      </ul>
      <p className="mt-2">Kept, without anything that names you (shown as "Deleted user"):</p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        <li>
          Hackathon entries that have been judged or decided (submitted before a deadline that has
          passed, a winner, or an accepted bounty claim), so judges' scores, winners and prize
          payments stay correct. Their pitch is cleared; the payout wallet stays so a prize can
          still be paid.
        </li>
        <li>Comments you wrote, and scores you gave as a judge.</li>
        <li>Hackathons you organise alongside others, and your draft hackathons.</li>
        <li>Likes you gave, which only ever count and are never shown by person.</li>
      </ul>
      <p className="mt-2">
        If you are the only organiser of a published hackathon, add another organiser to it before
        deleting your account, so its builders still have one. You can also delete a single project
        from its page, and any image you uploaded from Your uploads on the Account page, without
        deleting your account. For anything else, email{" "}
        <a href="mailto:devstationlabs@gmail.com" className="text-primary hover:underline">
          devstationlabs@gmail.com
        </a>{" "}
        from the address you registered with.
      </p>
    </div>
  );
}
