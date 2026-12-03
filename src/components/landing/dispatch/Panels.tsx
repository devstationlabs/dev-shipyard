import { useEffect, useState } from "react";
import { ArrowUpRight, Check, Minus, Plus } from "lucide-react";
import { Reveal } from "@/components/landing/Reveal";
import { useNetworkStatus } from "@/hooks/useChainData";
import { useCombinedDeployStats } from "@/hooks/useProjectRegistry";
import { DEFAULT_CHAIN, qieMainnet, qieTestnet } from "@/lib/chains";
import { TEMPLATES, type TemplateCategory } from "@/lib/data/templates";
import { withCommas } from "@/lib/explorer/format";
import { formatGas } from "@/lib/format-gas";
import { consoleHref, docsHref } from "@/lib/site-hosts";
import { cn } from "@/lib/utils";
import { BevelButton, Panel, PanelHead } from "./primitives";

// The paper panels, with the template's sticky numbered index beside them.
// Every figure here is live or factual: the template's invented metrics and
// testimonials have DevStation equivalents that are real, or are left out.

const INDEX = [
  ["capabilities", "Capabilities"],
  ["numbers", "Live numbers"],
  ["features", "Features"],
  ["templates", "Templates"],
  ["networks", "Networks"],
  ["docs", "Docs"],
  ["faq", "FAQ"],
] as const;

function SectionIndex() {
  const [current, setCurrent] = useState<string>(INDEX[0][0]);
  useEffect(() => {
    const seen = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setCurrent(e.target.id);
      },
      { rootMargin: "-40% 0px -55% 0px" },
    );
    for (const [id] of INDEX) {
      const el = document.getElementById(id);
      if (el) seen.observe(el);
    }
    return () => seen.disconnect();
  }, []);
  return (
    <nav className="sticky top-20 hidden self-start lg:block" aria-label="Sections">
      {INDEX.map(([id, label], i) => (
        <a
          key={id}
          href={`#${id}`}
          className={cn(
            "flex items-center gap-3 border-b border-border/60 py-2 text-[13px] transition",
            current === id ? "text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          <span
            className={cn("font-mono text-[11px]", current === id ? "text-primary" : "text-meta")}
          >
            0{i + 1}
          </span>
          {label}
        </a>
      ))}
    </nav>
  );
}

export function Panels() {
  return (
    <div className="border-b border-border/60">
      <div className="mx-auto grid w-full max-w-[1440px] gap-10 px-4 py-14 sm:px-6 lg:grid-cols-[110px_minmax(0,1fr)] lg:px-8 lg:py-20">
        <SectionIndex />
        <div className="min-w-0 space-y-10">
          <Capabilities />
          <Numbers />
          <Features />
          <Templates />
          <Networks />
          <DocsPanel />
          <Faq />
        </div>
      </div>
    </div>
  );
}

/* ─────────────── 01 Capabilities ─────────────── */

const CODE = `// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

contract Coin is ERC20 {
    constructor() ERC20("Coin", "COIN") {
        _mint(msg.sender, 1_000_000 * 10 ** decimals());
    }
}`;

const CAPS = [
  ["Write", "Describe it to the AI, or write it in the editor with OpenZeppelin imports."],
  ["Compile", "solc runs in your browser, versions 0.7.0 through 0.8.26."],
  ["Deploy", "Your wallet signs; the deployment is recorded onchain."],
  ["Inspect", "Verify the source, decode transactions, name the contract."],
];

function Capabilities() {
  const [active, setActive] = useState(0);
  return (
    <Panel id="capabilities">
      <PanelHead
        kicker="Capabilities"
        title="Four layers that write, ship and explain."
        note="One console for the whole contract lifecycle on QIE, from the first line of Solidity to a verified, named contract."
      />
      <div className="px-4 sm:px-8">
        <div className="ds-notch bg-[var(--paper-3)] p-3 sm:p-5">
          <div className="grid gap-px overflow-hidden bg-border/40 font-mono text-[12px] lg:grid-cols-[1.4fr_1fr]">
            <div className="min-w-0 bg-background p-5 text-foreground">
              <div className="mb-3 flex items-center justify-between text-[10.5px] text-meta">
                <span>contracts/Coin.sol</span>
                <span>solc 0.8.20 · shanghai</span>
              </div>
              <pre className="overflow-x-auto leading-relaxed text-muted-foreground">
                {CODE.split("\n").map((line, i) => (
                  <div key={i}>
                    <span className="mr-4 inline-block w-4 text-right text-meta">{i + 1}</span>
                    <span className={line.startsWith("//") ? "text-meta" : undefined}>
                      {line || " "}
                    </span>
                  </div>
                ))}
              </pre>
            </div>
            <div className="space-y-3 bg-surface p-5 text-muted-foreground">
              <div className="text-[10.5px] uppercase tracking-wider text-meta">Run output</div>
              {[
                ["Compiled", "Coin · 0 errors"],
                ["Security review", "passed"],
                ["Deployed", "QIE Mainnet"],
                ["Recorded", "ProjectRegistry"],
                ["Verified", "source matches"],
              ].map(([k, v]) => (
                <div
                  key={k}
                  className="flex items-center justify-between border-b border-border/60 pb-2"
                >
                  <span className="flex items-center gap-2">
                    <Check className="h-3 w-3 text-success" />
                    {k}
                  </span>
                  <span className="text-meta">{v}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-6 px-6 py-8 sm:px-10 lg:grid-cols-4">
        {CAPS.map(([title, body], i) => (
          <button
            key={title}
            onMouseEnter={() => setActive(i)}
            onFocus={() => setActive(i)}
            className="text-left"
          >
            <span
              className={cn(
                "mb-4 block h-0.5 w-10 transition-colors",
                active === i ? "bg-[var(--paper-ink)]" : "bg-transparent",
              )}
            />
            <span className="block font-mono text-[11px] font-semibold uppercase tracking-wider">
              {title}
            </span>
            <span className="mt-1.5 block text-[13px] leading-relaxed text-[var(--paper-muted)]">
              {body}
            </span>
          </button>
        ))}
      </div>
    </Panel>
  );
}

/* ─────────────── 02 Live numbers ─────────────── */

function Numbers() {
  const { data: net } = useNetworkStatus(DEFAULT_CHAIN.id);
  const stats = useCombinedDeployStats();
  const online = net?.status === "online";
  const gas = formatGas(
    net && "gasPrice" in net ? (net as { gasPrice?: string }).gasPrice : undefined,
    net?.gasPriceGwei ?? 0,
  );
  const block =
    online && "blockNumber" in net ? (net as { blockNumber: number }).blockNumber : null;
  const cards: Array<{ label: string; sub: string; value: string; accent?: boolean }> = [
    {
      label: "Contracts deployed",
      sub: "Recorded in the ProjectRegistry",
      value: stats.totalDeployments != null ? withCommas(stats.totalDeployments) : "-",
      accent: true,
    },
    {
      label: "Builders",
      sub: "Unique deploying wallets",
      value: stats.onChain ? withCommas(stats.uniqueDeployers) : "-",
    },
    { label: "Templates", sub: "Ready to deploy", value: String(TEMPLATES.length) },
    {
      label: "Latest block",
      sub: qieMainnet.name,
      value: block != null ? withCommas(block) : "-",
    },
    { label: "Gas price", sub: qieMainnet.name, value: online ? gas.text : "-" },
    { label: "Networks", sub: "QIE Mainnet and Testnet", value: "2" },
  ];
  return (
    <Panel id="numbers">
      <PanelHead
        kicker="Live numbers"
        title={
          <>
            The chain, read live
            <br />
            as you scroll.
          </>
        }
        note="Read from QIE and the onchain registries when this page loads. Nothing here is a mock-up."
      />
      <div className="grid gap-px bg-[var(--paper-line)] p-px sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c, i) => (
          <Reveal
            key={c.label}
            delay={i * 60}
            className={cn(
              "flex min-h-[170px] flex-col justify-between p-6",
              c.accent ? "bg-primary text-primary-foreground" : "bg-[var(--paper)]",
            )}
          >
            <div>
              <div className="font-mono text-[11px] font-semibold uppercase tracking-wider">
                {c.label}
              </div>
              <div
                className={cn(
                  "mt-1 text-[12px]",
                  c.accent ? "text-primary-foreground/80" : "text-[var(--paper-muted)]",
                )}
              >
                {c.sub}
              </div>
            </div>
            <div className="text-[40.5px] font-normal leading-none tracking-[-0.05em]">
              {c.value}
            </div>
          </Reveal>
        ))}
      </div>
      <div className="h-6" />
    </Panel>
  );
}

/* ─────────────── 03 Features ─────────────── */

function Venn() {
  return (
    <svg viewBox="0 0 120 120" className="h-28 w-28" fill="none" stroke="currentColor">
      <circle cx="48" cy="48" r="30" />
      <circle cx="72" cy="48" r="30" />
      <circle cx="60" cy="72" r="30" />
    </svg>
  );
}
function Prism() {
  return (
    <svg viewBox="0 0 120 120" className="h-28 w-28" fill="none" stroke="currentColor">
      <path d="M60 12 L104 100 L16 100 Z" />
      <path d="M60 12 L60 100 M60 12 L38 100 M60 12 L82 100 M60 12 L27 100 M60 12 L93 100" />
    </svg>
  );
}
function Rings() {
  return (
    <svg viewBox="0 0 120 120" className="h-28 w-28" fill="none" stroke="currentColor">
      <circle cx="60" cy="60" r="44" />
      <circle cx="60" cy="68" r="32" />
      <circle cx="60" cy="76" r="20" />
      <circle cx="60" cy="82" r="10" />
    </svg>
  );
}

const FEATURES = [
  {
    title: "Code with AI",
    art: Venn,
    body: "Describe a contract and Qwen writes it, compiles it, fixes its own errors and deploys it with your wallet, after a security review.",
  },
  {
    title: "Routebook",
    art: Prism,
    body: "Paste any transaction hash and read it as a call tree: internal calls, arguments, token movements, approvals and revert reasons.",
  },
  {
    title: "Onchain registries",
    art: Rings,
    body: "Every deployment is recorded on QIE, and contracts carry names in the Label Registry, checked against who really deployed them.",
  },
];

function Features() {
  return (
    <Panel id="features">
      <PanelHead
        kicker="Features"
        title={
          <>
            Core systems behind
            <br />
            every deploy.
          </>
        }
        note="The parts that turn a description into a contract you can read, trust and find again."
      />
      <div className="grid border-t border-[var(--paper-line)] md:grid-cols-3">
        {FEATURES.map((f, i) => (
          <div
            key={f.title}
            className={cn(
              "flex flex-col",
              i > 0 && "border-t border-[var(--paper-line)] md:border-l md:border-t-0",
            )}
          >
            <div className="flex items-center justify-between px-6 pt-6 sm:px-8">
              <span className="text-[17.5px] tracking-[-0.02em]">{f.title}</span>
              <span className="font-mono text-[10.5px] text-[var(--paper-muted)]">00{i + 1}</span>
            </div>
            <div className="relative m-6 flex aspect-square items-center justify-center bg-[var(--paper-2)] text-[var(--paper-muted)] sm:m-8">
              <f.art />
            </div>
            <p className="mt-auto border-t border-[var(--paper-line)] bg-[var(--paper-2)] px-6 py-6 text-[13px] leading-relaxed text-[var(--paper-muted)] sm:px-8">
              {f.body}
            </p>
          </div>
        ))}
      </div>
    </Panel>
  );
}

/* ─────────────── 04 Templates (the template's integrations panel) ─────────────── */

const CATEGORIES: Array<"All" | TemplateCategory> = [
  "All",
  "Token Standards",
  "NFT",
  "DeFi",
  "Governance",
  "Utility",
];

/** "SimpleERC721" → "721", "MembershipPass" → "MP". */
function monogram(name: string): string {
  const erc = name.match(/ERC(\d+)/);
  if (erc) return erc[1];
  const caps = name.replace(/^Simple/, "").match(/[A-Z]/g) ?? [];
  return (caps.slice(0, 2).join("") || name.slice(0, 2)).toUpperCase();
}

function Templates() {
  const [cat, setCat] = useState<(typeof CATEGORIES)[number]>("All");
  const shown = TEMPLATES.filter((t) => cat === "All" || t.category === cat).slice(0, 6);
  return (
    <Panel id="templates">
      <PanelHead
        kicker="Templates"
        title={
          <>
            Start from a contract
            <br />
            that already compiles.
          </>
        }
        note="Configure the constructor, deploy to QIE and get an onchain record. Reviewed, not independently audited."
      />
      <div className="grid gap-px border-t border-[var(--paper-line)] bg-[var(--paper-line)] lg:grid-cols-[240px_minmax(0,1fr)]">
        <div className="flex flex-col bg-[var(--paper)] p-6">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              onClick={() => setCat(c)}
              className={cn(
                "flex items-center justify-between py-2.5 text-left font-mono text-[11px] font-semibold uppercase tracking-wider transition",
                cat === c
                  ? "text-[var(--paper-ink)]"
                  : "text-[var(--paper-muted)] hover:text-[var(--paper-ink)]",
              )}
            >
              {c}
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  cat === c ? "bg-primary" : "bg-[var(--paper-line)]",
                )}
              />
            </button>
          ))}
          <a
            href={consoleHref("/launchkit/marketplace")}
            className="mt-auto pt-8 font-mono text-[11px] uppercase tracking-wider text-[var(--paper-muted)] hover:text-primary"
          >
            Browse the marketplace →
          </a>
        </div>
        <div className="grid gap-px sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((t) => (
            <a
              key={t.id}
              href={consoleHref(`/launchkit/marketplace/b-${t.id}`)}
              className="group flex min-h-[180px] flex-col justify-between bg-[var(--paper)] p-6 transition hover:bg-[var(--paper-2)]"
            >
              <div className="flex items-start justify-between">
                <span className="flex h-9 w-9 items-center justify-center bg-[var(--paper-3)] font-mono text-[13px] font-bold">
                  {monogram(t.name)}
                </span>
                <ArrowUpRight className="h-4 w-4 text-[var(--paper-muted)] transition group-hover:text-primary" />
              </div>
              <div>
                <div className="font-mono text-[12px] font-semibold uppercase tracking-wider">
                  {t.name}
                </div>
                <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-[var(--paper-muted)]">
                  {t.description}
                </p>
              </div>
            </a>
          ))}
        </div>
      </div>
    </Panel>
  );
}

/* ─────────────── 05 Networks (the template's pricing table) ─────────────── */

type Cell = string | boolean;
const NETWORK_ROWS: Array<[string, Cell, Cell]> = [
  ["Chain ID", String(qieMainnet.id), String(qieTestnet.id)],
  ["Gas token", "QIE", "QIE (test)"],
  ["Gas-free deploys", true, false],
  ["Public faucet", false, true],
  ["Built-in explorer", true, true],
  ["Onchain registries", true, true],
  ["Marketplace payouts", true, false],
];

function Networks() {
  return (
    <Panel id="networks">
      <PanelHead
        kicker="Networks"
        title={
          <>
            Built for QIE,
            <br />
            mainnet and testnet.
          </>
        }
        note="Pick a network in the console and everything follows it: templates, deploys and the explorer."
      />
      <div className="overflow-x-auto border-t border-[var(--paper-line)]">
        <table className="w-full min-w-[560px] text-[13px]">
          <thead>
            <tr className="border-b border-[var(--paper-line)] text-left align-bottom">
              <th className="w-[34%] p-6 text-[12px] font-normal text-[var(--paper-muted)]">
                Every network runs Blockscout, so verification and the explorer work the same on
                each.
              </th>
              <th className="bg-[var(--paper-2)] p-6 font-normal">
                <div className="font-mono text-[11px] font-semibold uppercase tracking-wider">
                  QIE Mainnet
                </div>
                <div className="mt-1 text-[26.5px] tracking-[-0.04em]">Default</div>
                <BevelButton href={consoleHref()} tone="ink" className="mt-4 w-full">
                  Open console
                </BevelButton>
              </th>
              <th className="p-6 font-normal">
                <div className="font-mono text-[11px] font-semibold uppercase tracking-wider">
                  QIE Testnet
                </div>
                <div className="mt-1 text-[26.5px] tracking-[-0.04em]">Free to try</div>
                <BevelButton
                  href={consoleHref("/explorer/testnet")}
                  tone="paper"
                  className="mt-4 w-full"
                >
                  Open explorer
                </BevelButton>
              </th>
            </tr>
          </thead>
          <tbody>
            {NETWORK_ROWS.map(([label, main, test]) => (
              <tr key={label} className="border-b border-[var(--paper-line)] last:border-0">
                <td className="px-6 py-3.5 text-[var(--paper-muted)]">{label}</td>
                {[main, test].map((v, i) => (
                  <td
                    key={i}
                    className={cn("px-6 py-3.5 text-center", i === 0 && "bg-[var(--paper-2)]")}
                  >
                    {typeof v === "boolean" ? (
                      v ? (
                        <span className="mx-auto block h-2 w-2 rounded-full bg-[var(--paper-ink)]" />
                      ) : (
                        <Minus className="mx-auto h-3 w-3 text-[var(--paper-muted)]" />
                      )
                    ) : (
                      v
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

/* ─────────────── 06 Docs (the template's blog) ─────────────── */

const DOCS = [
  {
    title: "Quickstart: from a wallet to a deployed contract",
    path: "/docs/quickstart",
    tag: "Guide",
    art: Prism,
  },
  { title: "Code with AI: chat and agent mode", path: "/docs/ai", tag: "Guide", art: Venn },
  {
    title: "Routebook: reading a transaction",
    path: "/docs/routebook",
    tag: "Reference",
    art: Rings,
  },
];

function DocsPanel() {
  return (
    <Panel id="docs">
      <PanelHead
        kicker="Docs"
        title={
          <>
            Guides, references
            <br />
            and the CLI.
          </>
        }
        note="Everything the console does, written down: networks, templates, verification, the coding agent and the terminal CLI."
      />
      <div className="grid border-t border-[var(--paper-line)] md:grid-cols-3">
        {DOCS.map((d, i) => (
          <a
            key={d.path}
            href={docsHref(d.path)}
            className={cn(
              "group flex flex-col p-6 transition hover:bg-[var(--paper-2)] sm:p-8",
              i > 0 && "border-t border-[var(--paper-line)] md:border-l md:border-t-0",
            )}
          >
            <div className="flex aspect-[4/3] items-center justify-center bg-[var(--paper-2)] text-[var(--paper-muted)] transition group-hover:text-primary">
              <d.art />
            </div>
            <div className="mt-5 text-[16.5px] leading-snug tracking-[-0.02em]">{d.title}</div>
            <div className="mt-8 flex items-center justify-between font-mono text-[10.5px] uppercase tracking-wider text-[var(--paper-muted)]">
              <span>{d.tag}</span>
              <span className="group-hover:text-primary">Read →</span>
            </div>
          </a>
        ))}
      </div>
    </Panel>
  );
}

/* ─────────────── 07 FAQ ─────────────── */

const QUESTIONS = [
  [
    "Is DevStation free?",
    "Yes. You only pay network gas for what you deploy, and on QIE Mainnet DevStation can top your wallet up for the deploy itself.",
  ],
  [
    "Do I need to install anything?",
    "No. Contracts compile in your browser and deploy through the wallet you already use. The terminal CLI is optional.",
  ],
  [
    "Which networks are supported?",
    "QIE Mainnet and QIE Testnet. Pick one in the console and every page follows it.",
  ],
  [
    "Which AI model writes the code?",
    "Qwen3.8 27B, through DevStation's own server. No API key is needed, and none is sent to your browser.",
  ],
  [
    "Are the templates audited?",
    "They are reviewed and tested, but not independently audited. Read the source before deploying anything that will hold real value.",
  ],
  [
    "Who owns the contracts I deploy?",
    "You do. Your wallet signs and sends every deployment, so it is the deployer of record on QIE and in the registries.",
  ],
];

function Faq() {
  const [open, setOpen] = useState(0);
  return (
    <Panel id="faq">
      <div className="grid gap-10 p-6 sm:p-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)]">
        <div className="flex flex-col">
          <h2 className="text-3xl font-normal leading-[1.15] tracking-[-0.045em] sm:text-[40.5px]">
            Frequently asked
            <br />
            questions
          </h2>
          <div className="mt-auto border-t border-[var(--paper-line)] pt-5">
            <div className="font-mono text-[11px] font-semibold uppercase tracking-wider">
              Still have questions?
            </div>
            <div className="mt-3 flex items-end justify-between gap-4">
              <p className="max-w-xs text-[13px] text-[var(--paper-muted)]">
                The docs cover every page of the console, network by network.
              </p>
              <BevelButton href={docsHref("/docs/faq")} tone="paper" className="px-4 py-2">
                Read the docs
              </BevelButton>
            </div>
          </div>
        </div>
        <div className="space-y-2">
          {QUESTIONS.map(([q, a], i) => (
            <div key={q} className="bg-[var(--paper-2)]">
              <button
                onClick={() => setOpen(open === i ? -1 : i)}
                className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-[14px]"
                aria-expanded={open === i}
              >
                {q}
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--paper-line)]">
                  {open === i ? <Minus className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                </span>
              </button>
              {open === i && (
                <p className="animate-fade-up px-5 pb-5 text-[13px] leading-relaxed text-[var(--paper-muted)]">
                  {a}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>
    </Panel>
  );
}
