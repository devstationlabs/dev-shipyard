import { createFileRoute } from "@tanstack/react-router";
import { Bot } from "lucide-react";
import {
  DocPage,
  H2,
  P,
  Table,
  Callout,
  Code,
  C,
  ConsoleLink,
  DocLink,
} from "@/components/docs/primitives";
import { CODING_AGENT_URL } from "@/lib/site-hosts";

// Roots, the Coding Agent, is its own site with its own code (a separate
// repository). This page says what it is and how it meets the console; what
// Roots itself can do is documented, and changes, there.

export const Route = createFileRoute("/docs/coding-agent")({
  head: () => ({ meta: [{ title: "Coding Agent (Roots) · DevStation Docs" }] }),
  component: CodingAgentDocs,
});

const rootsHost = (() => {
  try {
    return new URL(CODING_AGENT_URL).host;
  } catch {
    return CODING_AGENT_URL;
  }
})();

function CodingAgentDocs() {
  return (
    <DocPage
      title="Coding Agent (Roots)"
      icon={Bot}
      intro="Roots is DevStation's app builder: describe the app you want in plain English and it builds it. It is a separate site, with its own sign-in and its own storage, linked from the console wherever you see Coding Agent."
    >
      <H2>Open it</H2>
      <P>
        Go to{" "}
        <a
          href={CODING_AGENT_URL}
          target="_blank"
          rel="noopener"
          className="text-primary hover:underline"
        >
          {rootsHost}
        </a>
        . The Coding Agent entries in the console sidebar, on the start screen and on the Apps page
        open it in a new tab. The old console addresses <C>/launchkit/coding-agent</C> and{" "}
        <C>/launchkit/app-builder</C> redirect there, so existing links still work.
      </P>

      <H2>Roots and the console</H2>
      <Table
        head={["", "Where it lives"]}
        rows={[
          ["Building an app from an idea", "Roots"],
          ["Writing, compiling and deploying contracts yourself", "The console's editor"],
          [
            "Apps cloned from the Marketplace, made with build in the editor's terminal, or made with the earlier in-console builder",
            <>
              The console&apos;s <ConsoleLink to="/launchkit/apps">Apps</ConsoleLink> page, in the
              browser they were made in
            </>,
          ],
          ["Any contract on QIE, deployed from either", "The console's explorer"],
        ]}
      />
      <P>
        Nothing else is shared: Roots keeps its own projects and sign-in, and the console keeps its
        own.
      </P>

      <Callout title="Apps from the earlier builder do not move to Roots">
        Before Roots, the console had a builder of its own, and the apps made with it are saved in
        the browser that made them. Roots cannot see that storage, so they cannot be opened there.
        They are still listed on the Apps page, where each one can be downloaded, pushed to GitHub,
        published or sold.
      </Callout>

      <H2>An agent in your terminal</H2>
      <P>
        For work on your own machine, with your own tools, the DevStation CLI has a coding agent of
        its own:
      </P>
      <Code code={`npm install -g @devstationlabs/cli\ndevstation`} />
      <P>
        See <DocLink to="/docs/cli/install">Install the CLI</DocLink>.
      </P>
    </DocPage>
  );
}
