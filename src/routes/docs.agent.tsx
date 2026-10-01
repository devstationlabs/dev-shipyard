import { createFileRoute } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { Bullets, Callout, ConsoleLink, DocPage, H2, P, Steps } from "@/components/docs/primitives";

export const Route = createFileRoute("/docs/agent")({ head: () => ({ meta: [{ title: "DevStation Agent · Docs" }] }), component: AgentDocs });

function AgentDocs() {
  return <DocPage title="DevStation Agent" icon={Sparkles} intro="Describe what you want to build, change, deploy, or understand. DevStation chooses the tools and keeps the work in a project.">
    <H2>Start with an outcome</H2>
    <P><ConsoleLink to="/agent">Open DevStation Agent</ConsoleLink> and say what you want. You can ask a question, explain a contract, build an application, fix an issue, or prepare a deployment in the same conversation. For an idea with missing product decisions, the agent asks only for details that change the result.</P>
    <Bullets items={[
      "A visual application can show files and a preview.",
      "A contract-only task shows the source and deployment preparation, without an unrelated frontend.",
      "Questions and explanations stay in the conversation and do not modify project files.",
      "Returning to a project restores its conversation and saved source files.",
    ]} />
    <H2>Deploy a contract</H2>
    <Steps steps={[
      { title: "Prepare", body: "The agent inspects and checks the contract. You can review the generated source." },
      { title: "Review", body: "Choose the network and check constructor values." },
      { title: "Authorize", body: "Connect and verify your wallet only when you are ready to deploy. Your wallet asks you to sign." },
      { title: "Confirm", body: "DevStation waits for the receipt, records the deployment, and offers source verification." },
    ]} />
    <Callout tone="warning">Deploying on mainnet spends real network fees. The agent prepares the action and your wallet makes the final authorization.</Callout>
    <H2>Continue from the CLI</H2>
    <P>Run <code>devstation login</code> to sign in with an email code, <code>devstation projects</code> to list projects, and <code>devstation use &lt;project-id&gt;</code> to select one. Running <code>devstation</code> then continues that account project through the same agent endpoint as the web console.</P>
    <H2>Advanced work</H2>
    <P>Open Files or Work plan and technical details when you want source code, tool events, and diagnostics. Existing template, editor, explorer, and deployment tools remain available for specialized tasks.</P>
  </DocPage>;
}
