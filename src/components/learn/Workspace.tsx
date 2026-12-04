import { Link } from "@tanstack/react-router";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useBlockNumber } from "wagmi";
import { FileCode2, Home } from "lucide-react";
import { qieTestnet } from "@/lib/chains";
import { cn } from "@/lib/utils";
import { ResizeHandle } from "@/components/layout/ResizeHandle";
import { useResizable } from "@/hooks/useResizable";

// The IDE frame the tutorials live in: a side panel (the tutorial list, or a
// tutorial's steps), a tab bar over the main area (Home, or the lesson's
// file), and a terminal along the bottom. The same arrangement developers
// know from Remix, in DevStation's own style.

export function WorkspaceShell({
  side,
  tabs,
  children,
  bottom,
}: {
  side: ReactNode;
  tabs: ReactNode;
  children: ReactNode;
  bottom: ReactNode;
}) {
  // Both remembered per browser; on phones the panels stack and keep their
  // natural sizes.
  const side_ = useResizable("devstation-learn-side", 360, 240, 640);
  const term = useResizable("devstation-learn-terminal", 200, 96, 640);
  return (
    <div
      className="flex min-h-screen flex-col lg:h-screen lg:flex-row"
      style={{ "--side-w": `${side_.size}px`, "--term-h": `${term.size}px` } as CSSProperties}
    >
      <aside className="flex flex-col border-b border-border bg-surface lg:h-full lg:w-[var(--side-w)] lg:shrink-0 lg:overflow-y-auto lg:border-b-0 lg:border-r">
        {side}
      </aside>
      <ResizeHandle
        axis="x"
        label="Resize the tutorials panel"
        size={side_.size}
        onSize={side_.set}
        onReset={side_.reset}
        min={side_.min}
        max={side_.max}
      />
      <section className="flex min-h-[70vh] min-w-0 flex-1 flex-col lg:h-full">
        <div className="flex items-end gap-px overflow-x-auto border-b border-border bg-surface px-2 pt-1.5">
          {tabs}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        <ResizeHandle
          axis="y"
          invert
          label="Resize the terminal"
          size={term.size}
          onSize={term.set}
          onReset={term.reset}
          min={term.min}
          max={term.max}
        />
        <div className="flex max-h-[42vh] min-h-[150px] flex-col border-t border-border bg-surface lg:h-[var(--term-h)] lg:max-h-[75vh] lg:min-h-[96px] lg:shrink-0">
          {bottom}
        </div>
      </section>
    </div>
  );
}

/** One tab in the tab bar: Home, or a file. */
export function WorkspaceTab({
  label,
  active,
  to,
  kind,
}: {
  label: string;
  active?: boolean;
  to?: string;
  kind: "home" | "file";
}) {
  const Icon = kind === "home" ? Home : FileCode2;
  const body = (
    <>
      <Icon className={cn("h-3.5 w-3.5", kind === "file" ? "text-primary" : "")} />
      <span>{label}</span>
    </>
  );
  const cls = cn(
    "inline-flex shrink-0 items-center gap-1.5 rounded-t border border-b-0 px-3 py-1.5 font-mono text-[11px]",
    active
      ? "border-border bg-background text-foreground"
      : "border-transparent text-meta hover:text-foreground",
  );
  return to && !active ? (
    <Link to={to} className={cls}>
      {body}
    </Link>
  ) : (
    <span className={cls} aria-current={active ? "page" : undefined}>
      {body}
    </span>
  );
}

/** The terminal's welcome: what DevStation is, what to do first, and the
 *  live QIE Testnet block, so it is plainly connected to a real chain. */
export function WelcomeTerminal() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const { data: block } = useBlockNumber({
    chainId: qieTestnet.id,
    watch: true,
    query: { enabled: mounted },
  });
  const lines: Array<[string, string]> = [
    ["text-foreground", "DevStation for QIE"],
    ["text-muted-foreground", "· Pick a tutorial on the left"],
  ];
  return (
    <>
      <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 font-mono text-[11px]">
        <span className="text-foreground">Terminal</span>
        <span className="ml-auto inline-flex items-center gap-1.5 text-meta">
          <span
            className={cn("h-1.5 w-1.5 rounded-full", block ? "bg-success" : "bg-warning")}
            aria-hidden
          />
          {mounted && block ? `QIE Testnet · block #${block.toLocaleString()}` : "QIE Testnet"}
        </span>
      </div>
      <div className="flex-1 overflow-y-auto bg-background/60 p-3 font-mono text-[12px] leading-relaxed">
        {lines.map(([cls, text]) => (
          <p key={text} className={cls}>
            {text}
          </p>
        ))}
        <p className="mt-1 text-primary">
          {">"}{" "}
          <span className="inline-block h-3.5 w-1.5 translate-y-0.5 animate-pulse bg-primary" />
        </p>
      </div>
    </>
  );
}
