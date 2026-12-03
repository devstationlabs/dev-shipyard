import { createFileRoute } from "@tanstack/react-router";
import { Wallet } from "lucide-react";
import { DocPage, H2, P, Bullets, Callout, ConsoleLink } from "@/components/docs/primitives";

export const Route = createFileRoute("/docs/wallets")({
  head: () => ({ meta: [{ title: "Wallets · DevStation Docs" }] }),
  component: Wallets,
});

function Wallets() {
  return (
    <DocPage
      title="Wallets"
      icon={Wallet}
      intro="Your wallet is your account. There is no sign-up: deployments, purchases, earnings and your profile all belong to the wallet that made them."
    >
      <H2>Kinds of wallet</H2>
      <Bullets
        items={[
          <>
            <strong className="text-foreground">An instant wallet</strong>: choose{" "}
            <strong className="text-foreground">Start instantly</strong> in the wallet panel and a
            wallet is created in this browser on QIE Testnet. No sign-up, no extension, no password
            or recovery phrase to deal with first. It lives only in this browser, so secure it from
            Settings (set a password and save its 12-word recovery phrase) before you use it for
            anything of value.
          </>,
          <>
            <strong className="text-foreground">Free test QIE</strong>: on QIE Testnet, any
            connected wallet holding less than half a test QIE gets a{" "}
            <strong className="text-foreground">Get test QIE</strong> button in the wallet panel, on
            the start screen and on the approval screen when gas runs short. One per wallet per day;
            the request is a signature, not a transaction, so it costs nothing.
          </>,
          <>
            <strong className="text-foreground">A DevStation wallet with a password</strong>,
            created in the console or imported from a recovery phrase you already have. A new
            wallet&apos;s recovery phrase is shown before you can continue, and the wallet is kept
            encrypted in this browser only. Every transaction is confirmed on DevStation&apos;s own
            review screen: the network, the contract, the amount and the cost.
          </>,
        ]}
      />

      <H2>Staying connected</H2>
      <P>
        Your connection survives page refreshes. It is cleared when you disconnect, clear your
        browser data, or close the browser. For a DevStation wallet,{" "}
        <ConsoleLink to="/settings">Settings</ConsoleLink> controls how long it stays unlocked.
      </P>

      <H2>Network mismatches</H2>
      <P>
        The network selected in the sidebar decides where things are read and sent, not the chain
        your wallet happens to be on. Before any transaction, the console checks the two agree and
        asks the wallet to switch if they do not.
      </P>

      <H2>Your wallet across DevStation</H2>
      <Bullets
        items={[
          "Deployments are recorded against it in the ProjectRegistry.",
          "Marketplace listings, purchases, tips and earnings belong to it.",
          "Your dashboard and public profile are keyed to its address.",
          "A .qie name it holds becomes your display name.",
          "Published apps can only be overwritten by the wallet that published them.",
        ]}
      />

      <Callout tone="warning">
        DevStation never asks for your recovery phrase or private key after a wallet is created, and
        no one from DevStation will. Anyone who asks for it is trying to take your funds.
      </Callout>
    </DocPage>
  );
}
