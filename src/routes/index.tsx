import { createFileRoute } from "@tanstack/react-router";
import { Closing, WordmarkFooter } from "@/components/landing/dispatch/Closing";
import { Panels } from "@/components/landing/dispatch/Panels";
import { Hero, LandingHeader, LiveRun, Overview } from "@/components/landing/dispatch/Top";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "DevStation: The AI Developer OS for QIE and Web3" },
      {
        name: "description",
        content:
          "The AI Developer OS for QIE and Web3. Describe what you want built and DevStation writes, tests, deploys and verifies the contracts, then generates the app.",
      },
    ],
  }),
  component: Landing,
});

// The landing page, laid out after the Dispatch template: a dark frame with
// a hero and exploded layer stack, a live run, then notched paper panels with
// a sticky section index, a closing call to action and the wordmark band.
function Landing() {
  return (
    <div id="top" className="ds-landing min-h-screen bg-background text-foreground">
      <LandingHeader />
      <main>
        <Hero />
        <LiveRun />
        <Overview />
        <Panels />
        <Closing />
      </main>
      <WordmarkFooter />
    </div>
  );
}
