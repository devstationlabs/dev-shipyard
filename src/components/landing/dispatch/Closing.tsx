import { ArrowUp, Github } from "lucide-react";
import { useNetworkStatus } from "@/hooks/useChainData";
import { DEFAULT_CHAIN } from "@/lib/chains";
import { CODING_AGENT_URL, consoleHref, docsHref } from "@/lib/site-hosts";
import { cn } from "@/lib/utils";
import { BevelButton, Kicker } from "./primitives";
import { SOURCE_REPO_URL } from "@/lib/source-repo";

// The template's closing call to action (concentric arcs, link columns) and
// its full-bleed accent band with the giant wordmark, in DevStation amber.

function Arcs() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 600 300"
      className="pointer-events-none absolute inset-x-0 bottom-0 mx-auto h-auto w-full max-w-[560px] text-border"
      fill="none"
      stroke="currentColor"
    >
      {[60, 110, 160, 210, 260, 300].map((r) => (
        <path key={r} d={`M${300 - r},300 A${r} ${r} 0 0 1 ${300 + r},300`} strokeWidth={1} />
      ))}
      <line x1="0" y1="300" x2="600" y2="300" strokeWidth={1} />
    </svg>
  );
}

const COLUMNS: Array<{ title: string; links: Array<[string, string]> }> = [
  {
    title: "Product",
    links: [
      ["Console", consoleHref()],
      ["Code with AI", consoleHref("/launchkit/ai")],
      ["Coding Agent", CODING_AGENT_URL],
      ["Contract Editor", consoleHref("/launchkit/editor")],
    ],
  },
  {
    title: "Explore",
    links: [
      ["Explorer", consoleHref("/explorer/mainnet")],
      ["Routebook", consoleHref("/routebook")],
      ["Marketplace", consoleHref("/launchkit/marketplace")],
      ["Leaderboard", consoleHref("/leaderboard")],
    ],
  },
  {
    title: "Learn",
    links: [
      ["Docs", docsHref()],
      ["Quickstart", docsHref("/docs/quickstart")],
      ["CLI", docsHref("/docs/cli")],
      ["Networks", docsHref("/docs/networks")],
    ],
  },
];

export function Closing() {
  return (
    <section className="relative overflow-hidden border-b border-border/60">
      <div className="mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-8">
        <div className="relative px-2 pb-52 pt-20 text-center sm:pb-80">
          <Kicker className="mx-auto max-w-xs text-primary">Start building</Kicker>
          <h2 className="mx-auto mt-8 max-w-3xl text-4xl font-normal leading-[1.08] tracking-[-0.05em] text-foreground sm:text-6xl">
            Describe your contract.
            <br />
            <span className="text-muted-foreground">We'll take it onchain.</span>
          </h2>
          <p className="mx-auto mt-6 max-w-md text-[14px] leading-relaxed text-muted-foreground">
            Connect a wallet and open the console. Nothing to install, and your keys never leave
            your wallet.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <BevelButton href={consoleHref()} tone="accent">
              Launch console
            </BevelButton>
            <BevelButton href={docsHref("/docs/quickstart")} tone="paper">
              Read the quickstart
            </BevelButton>
          </div>
          <Arcs />
        </div>
        <div className="grid grid-cols-3 gap-x-6 gap-y-10 border-t border-border/60 py-12 lg:grid-cols-[1.4fr_1fr_1fr_1fr_auto]">
          <p className="col-span-3 max-w-xs text-[13px] leading-relaxed text-muted-foreground lg:col-span-1">
            DevStation is the AI developer OS for QIE: write, deploy, verify and read smart
            contracts from one console.
          </p>
          {COLUMNS.map((col) => (
            <div key={col.title}>
              <div className="font-mono text-[11px] uppercase tracking-wider text-meta">
                {col.title}
              </div>
              <ul className="mt-4 space-y-2.5 text-[13px]">
                {col.links.map(([label, href]) => (
                  <li key={label}>
                    <a
                      href={href}
                      className="text-muted-foreground transition hover:text-foreground"
                    >
                      {label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <a
            href="#top"
            className="flex h-10 w-10 items-center justify-center self-start border border-border text-muted-foreground transition hover:border-primary hover:text-primary"
            aria-label="Back to top"
          >
            <ArrowUp className="h-4 w-4" />
          </a>
        </div>
      </div>
    </section>
  );
}

export function WordmarkFooter() {
  const { data: net } = useNetworkStatus(DEFAULT_CHAIN.id);
  const online = net?.status === "online";
  return (
    <footer className="bg-primary text-primary-foreground">
      <div className="mx-auto w-full max-w-[1440px] px-4 pt-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-4 font-mono text-[11px] uppercase tracking-wider">
          <span className="flex items-center gap-2">
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                online ? "bg-primary-foreground" : "bg-primary-foreground/40",
              )}
            />
            {online ? `${DEFAULT_CHAIN.name} online` : `${DEFAULT_CHAIN.name} status unknown`}
          </span>
          <span className="flex items-center gap-5">
            <a
              href={SOURCE_REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 hover:opacity-75"
            >
              <Github className="h-3.5 w-3.5" />
              GitHub
            </a>
            <span>© {new Date().getFullYear()} DevStation Labs</span>
          </span>
        </div>
        {/* Sized by the SVG, so the word always spans the band edge to edge. */}
        <svg
          aria-hidden
          viewBox="0 0 1000 150"
          className="mt-6 block h-auto w-full select-none fill-current"
        >
          <text
            x="0"
            y="146"
            textLength="1000"
            lengthAdjust="spacingAndGlyphs"
            className="font-mono font-bold"
            style={{ fontSize: 188 }}
          >
            DevStation
          </text>
        </svg>
      </div>
    </footer>
  );
}
