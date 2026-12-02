import { useEffect, useState } from "react";
import {
  ChevronDown,
  Compass,
  Cpu,
  Moon,
  Plus,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  Tags,
} from "lucide-react";
import { LogoMark } from "@/components/shared/Logo";
import { InstallButton } from "@/components/pwa/InstallButton";
import { HeroStage } from "@/components/landing/HeroStage";
import { Reveal } from "@/components/landing/Reveal";
import { consoleHref, docsHref } from "@/lib/site-hosts";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { BevelButton, Kicker, Ticks } from "./primitives";
import { LayerStack } from "./LayerStack";

/* ─────────────── Header ─────────────── */

export function LandingHeader() {
  const theme = useTheme((s) => s.theme);
  const toggle = useTheme((s) => s.toggle);
  // The server always renders the dark theme; the saved theme is only known
  // in the browser, so the icon follows it once mounted (no hydration mismatch).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const dark = !mounted || theme === "dark";
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background">
      <div className="mx-auto flex h-11 w-full max-w-[1440px] items-stretch px-4 sm:px-6 lg:px-8">
        {/* The amber tab, hanging from the top edge. */}
        <a
          href="/"
          aria-label="DevStation home"
          className="relative -mb-3 flex w-[92px] shrink-0 items-center justify-center bg-primary [clip-path:polygon(0_0,100%_0,100%_calc(100%-10px),calc(100%-10px)_100%,10px_100%,0_calc(100%-10px))]"
        >
          <LogoMark tone="ink" className="h-6 w-6" />
        </a>
        <span className="ml-4 hidden items-center font-mono text-[12.5px] font-bold tracking-tight lg:flex">
          Dev<span className="text-primary">Station</span>
        </span>

        <nav className="ml-auto hidden items-center gap-7 text-[12.5px] text-muted-foreground md:flex">
          <a href="#capabilities" className="hover:text-foreground">
            Capabilities
          </a>
          <a href="#templates" className="hover:text-foreground">
            Templates
          </a>
          <a href={consoleHref("/explorer/mainnet")} className="hover:text-foreground">
            Explorer
          </a>
          <a href={docsHref()} className="hover:text-foreground">
            Docs
          </a>
        </nav>

        <div className="ml-auto flex items-center gap-2 md:ml-6">
          <InstallButton className="hidden sm:inline-flex" />
          <button
            onClick={toggle}
            className="p-1.5 text-muted-foreground hover:text-primary"
            aria-label="Toggle theme"
            title={dark ? "Switch to light" : "Switch to dark"}
          >
            {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
        <a
          href={consoleHref()}
          className="ml-3 flex items-center bg-primary px-5 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-primary-foreground hover:bg-primary-hover"
        >
          Launch console
        </a>
      </div>
    </header>
  );
}

/* ─────────────── Hero ─────────────── */

const STAGES = [
  {
    title: "Write",
    points: [
      "Describe a contract to Code with AI, in chat or agent mode.",
      "Or write it yourself in the editor, OpenZeppelin imports included.",
      "Start from reviewed, ready-to-deploy templates.",
    ],
  },
  {
    title: "Compile",
    points: [
      "Real solc, compiled in your browser. Nothing to install.",
      "Versions 0.7.0 through 0.8.26, targeted for QIE.",
      "A security review gates the agent before anything deploys.",
    ],
  },
  {
    title: "Deploy",
    points: [
      "Your wallet signs and sends: you are the deployer of record.",
      "On QIE Mainnet, DevStation can top your wallet up for the deploy.",
      "Every deployment is recorded in the onchain ProjectRegistry.",
    ],
  },
  {
    title: "Verify",
    points: [
      "Source verified on QIE's explorer, straight from the console.",
      "Decode any transaction into a readable call tree in Routebook.",
      "Name contracts in the onchain Label Registry.",
    ],
  },
];

const RAIL = ["QIE", "Solidity", "OpenZeppelin"];

export function Hero() {
  const [active, setActive] = useState(0);
  const [touched, setTouched] = useState(false);

  // The stack cycles through the stages on its own until someone picks one.
  useEffect(() => {
    if (touched) return;
    const id = window.setInterval(() => setActive((a) => (a + 1) % STAGES.length), 4200);
    return () => window.clearInterval(id);
  }, [touched]);

  return (
    <section className="border-b border-border/60">
      <div className="mx-auto grid w-full max-w-[1440px] px-4 sm:px-6 lg:grid-cols-[92px_minmax(0,1fr)_minmax(0,1.05fr)] lg:px-8">
        {/* Left rail: what it is built on. */}
        <aside className="hidden flex-col border-r border-border/60 pt-36 lg:flex">
          <div className="px-2 pb-6 text-center font-mono text-[10px] leading-relaxed text-meta">
            Built on
          </div>
          {RAIL.map((name) => (
            <div
              key={name}
              className="flex h-20 items-center justify-center border-t border-border/60 font-mono text-[10px] text-muted-foreground"
            >
              {name === "QIE" ? (
                <img src="/chains/qie.png" alt="QIE" className="h-7 w-7 rounded-sm opacity-80" />
              ) : (
                name
              )}
            </div>
          ))}
          <div className="flex-1 border-t border-border/60" />
        </aside>

        {/* Copy column. */}
        <div className="border-border/60 py-12 lg:border-r lg:px-10 lg:py-16">
          <Kicker className="text-muted-foreground">AI developer OS for QIE</Kicker>
          <h1 className="mt-10 text-[48px] font-normal leading-[1] tracking-[-0.05em] sm:text-[64px] xl:text-[76px]">
            <span className="text-muted-foreground">Describe it.</span>
            <br />
            <span className="text-muted-foreground">Build it.</span>
            <br />
            <span className="text-foreground">Ship it.</span>
          </h1>
          <p className="mt-6 max-w-md text-[13.5px] leading-relaxed text-muted-foreground">
            Describe what you want built. DevStation writes, tests, deploys and verifies the
            contracts on QIE, then generates the app. Nothing to install.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-5">
            <BevelButton href={consoleHref()} className="min-w-[220px]">
              Launch console
            </BevelButton>
            <a
              href={docsHref("/docs/quickstart")}
              className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground hover:text-primary"
            >
              Read the quickstart →
            </a>
          </div>

          {/* The four stages, as an accordion that drives the stack. */}
          <div className="mt-14 border-t border-border/60">
            {STAGES.map((stage, i) => {
              const open = i === active;
              return (
                <div key={stage.title} className="border-b border-border/60">
                  <button
                    onClick={() => {
                      setTouched(true);
                      setActive(i);
                    }}
                    className="flex w-full items-center gap-4 py-3.5 text-left"
                    aria-expanded={open}
                  >
                    <span className="font-mono text-[10.5px] text-meta">0{i + 1}</span>
                    <span
                      className={cn(
                        "flex-1 text-[13.5px]",
                        open ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {stage.title} layer
                    </span>
                    <ChevronDown
                      className={cn(
                        "h-4 w-4 text-meta transition-transform",
                        open && "rotate-180 text-primary",
                      )}
                    />
                  </button>
                  {open && (
                    <ul className="animate-fade-up space-y-1.5 pb-4 pl-8">
                      {stage.points.map((p) => (
                        <li
                          key={p}
                          className="flex gap-2.5 text-[12.5px] leading-relaxed text-muted-foreground"
                        >
                          <Plus className="mt-0.5 h-3 w-3 shrink-0 text-meta" />
                          {p}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* The stack. */}
        <div className="flex items-center justify-center py-10 text-foreground lg:px-8">
          <LayerStack active={active} className="max-w-[520px]" />
        </div>
      </div>
    </section>
  );
}

/* ─────────────── Demo (the template's video slot) ───────────────
   An illustration of a run, not a recording or live data: it says so. */

export function LiveRun() {
  return (
    <section className="border-b border-border/60">
      <div className="mx-auto w-full max-w-[1440px] px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
        <div className="relative mx-auto max-w-[1100px] p-3 text-meta sm:p-5">
          <Ticks />
          <div className="flex items-center justify-between pb-3 font-mono text-[10px] uppercase tracking-wider text-meta">
            <span className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" /> Demo
            </span>
            <span>describe → compile → deploy → verify</span>
          </div>
          <div className="text-foreground">
            <HeroStage />
          </div>
        </div>
      </div>
    </section>
  );
}

/* ─────────────── Overview ─────────────── */

const RUN_STEPS = [
  { label: "Generate source", icon: Sparkles },
  { label: "Compile with solc", icon: Cpu },
  { label: "Security review", icon: ShieldCheck },
  { label: "Deploy and record", icon: Rocket },
];

const PILLARS = [
  {
    icon: Rocket,
    title: "LaunchKit",
    body: "Templates, the editor, Code with AI and guided deploys.",
  },
  {
    icon: Search,
    title: "Routebook",
    body: "Any transaction, decoded into a readable call tree.",
  },
  {
    icon: Compass,
    title: "Explorer",
    body: "Blocks, transactions, tokens and holders on QIE.",
  },
  {
    icon: Tags,
    title: "Registries",
    body: "Deployments and contract names, kept onchain.",
  },
];

export function Overview() {
  return (
    <section className="border-b border-border/60">
      <div className="mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-8">
        <div className="grid gap-12 py-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] lg:gap-16 lg:py-24 lg:pl-[92px]">
          <div className="lg:pl-10">
            <Kicker className="text-muted-foreground">Overview</Kicker>
            <Reveal>
              <p className="mt-16 text-[22px] leading-[1.35] tracking-[-0.02em] sm:text-[26px]">
                <span className="text-muted-foreground">DevStation is an </span>
                <span className="text-foreground">AI developer OS for QIE</span>
                <span className="text-muted-foreground"> that turns </span>
                <span className="text-foreground">a plain-language idea</span>
                <span className="text-muted-foreground"> into </span>
                <span className="text-foreground">a deployed, verified contract.</span>
              </p>
              <p className="mt-8 text-[22px] leading-[1.35] tracking-[-0.02em] sm:text-[26px]">
                <span className="text-muted-foreground">It brings </span>
                <span className="text-foreground">the editor, the compiler, your wallet</span>
                <span className="text-muted-foreground"> and </span>
                <span className="text-foreground">a block explorer</span>
                <span className="text-muted-foreground"> into one console, and keeps </span>
                <span className="text-foreground">the records that matter onchain.</span>
              </p>
            </Reveal>
          </div>

          {/* An agent run, as a stepped card. */}
          <Reveal className="relative self-start p-6 text-meta">
            <Ticks />
            <div className="flex items-center gap-3 pb-5 font-mono text-[10.5px]">
              <span className="text-foreground">Agent run</span>
              <span className="h-px flex-1 bg-border" />
              <span>Code with AI</span>
            </div>
            <ol className="space-y-2">
              {RUN_STEPS.map((step, i) => (
                <li key={step.label}>
                  <div className="flex items-center gap-4 border border-border/80 px-4 py-3.5 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                    <span className="text-meta">0{i + 1}</span>
                    <span className="flex-1 text-center text-foreground/90">{step.label}</span>
                    <step.icon className="h-4 w-4 text-meta" />
                  </div>
                  {i < RUN_STEPS.length - 1 && (
                    <div className="py-1 text-center font-mono text-[10.5px] text-meta">↓</div>
                  )}
                </li>
              ))}
            </ol>
          </Reveal>
        </div>

        <div className="grid grid-cols-2 gap-8 border-t border-border/60 py-12 sm:grid-cols-4 lg:pl-[132px]">
          {PILLARS.map((p, i) => (
            <Reveal key={p.title} delay={i * 80}>
              <p.icon className="h-4 w-4 text-meta" />
              <div className="mt-5 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-foreground">
                {p.title}
              </div>
              <p className="mt-1.5 max-w-[16rem] text-[12.5px] leading-relaxed text-muted-foreground">
                {p.body}
              </p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}
