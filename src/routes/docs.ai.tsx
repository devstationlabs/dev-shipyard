import { createFileRoute } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import {
  DocPage,
  H2,
  H3,
  P,
  Bullets,
  Steps,
  Callout,
  DocLink,
  C,
} from "@/components/docs/primitives";

export const Route = createFileRoute("/docs/ai")({
  head: () => ({ meta: [{ title: "Code with AI · DevStation Docs" }] }),
  component: CodeWithAI,
});

function CodeWithAI() {
  return (
    <DocPage
      title="Code with AI"
      icon={Sparkles}
      intro="Code with AI writes, audits and deploys smart contracts. Chat drafts and reviews contracts with you; Agent builds and ships one on its own, stopping for your signature."
    >
      <H2>Chat</H2>
      <P>
        Describe a contract and the assistant writes it, or paste one and ask for a security review
        with findings graded by severity. Every code block has an{" "}
        <strong className="text-foreground">Open in Editor</strong> button that drops the source
        into the <DocLink to="/docs/editor">Contract Editor</DocLink>. Answers are tailored to the
        network you have selected.
      </P>

      <H2>Agent</H2>
      <P>
        Switch to the Agent tab and describe a contract. It runs the whole loop, reporting each
        step:
      </P>
      <Steps
        steps={[
          { title: "Generate", body: "Writes a complete contract from your request." },
          { title: "Compile", body: "Compiles it in the browser and reads the compiler output." },
          {
            title: "Fix",
            body: "If compilation fails, it rewrites the source and compiles again, up to five times.",
          },
          {
            title: "Deploy",
            body: "When the constructor needs arguments, a form appears pre-filled with sensible values for you to check. Your wallet shows the real cost before you sign.",
          },
          { title: "Record", body: "Records the deployment and links it in the explorer." },
        ]}
      />
      <Callout tone="warning">
        Agent deploys are real transactions on the selected network. Check the network in the
        sidebar before you start, and read what your wallet asks you to sign.
      </Callout>

      <H2>The model</H2>
      <P>
        Both modes, the editor assistant and the terminal&apos;s <C>build</C> command run on Qwen3.8
        27B on the Fortytwo network. There is nothing to choose and no key to add: requests go
        through this deployment&apos;s server, which holds the key.
      </P>
      <H3>How the key is kept</H3>
      <Bullets
        items={[
          "The Fortytwo key lives on the server only and is never sent to your browser.",
          "Using the built-in AI asks your wallet for one free signature, so the shared key is not open to anyone on the internet.",
        ]}
      />
    </DocPage>
  );
}
