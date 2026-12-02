import { createFileRoute } from "@tanstack/react-router";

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
        them. Hackathons listed from another platform (marked with their organiser, such as QIE
        Hackathon 3.0 by QIE Blockchain) are run entirely by that organiser on their own site:
        register and submit there, under their terms.
      </p>
      <p className="mt-2">
        Submit only work you and your team made and have the right to share. Organisers may
        disqualify entries that break their rules.
      </p>

      <h2 className="mt-6 text-lg font-semibold">Deleting your data</h2>
      <p className="mt-2">
        To close your account and remove your data, email{" "}
        <a href="mailto:devstationlabs@gmail.com" className="text-primary hover:underline">
          devstationlabs@gmail.com
        </a>{" "}
        from the address you registered with.
      </p>
    </div>
  );
}
