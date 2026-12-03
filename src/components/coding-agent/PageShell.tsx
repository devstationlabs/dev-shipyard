import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { LogoMark } from "@/components/shared/Logo";
import { AGENT_PATH } from "@/lib/coding-agent/paths";
import { cn } from "@/lib/utils";
import { AgentFrame, AgentSidebar } from "./AgentSidebar";

// A full page of the app (account, connected accounts, updates): the header
// with a way back to where the person came from, and the page in a column.
// Pages, not pop-ups: each has its own address, survives a refresh and can be
// opened in a tab.

/** Where "Back" goes: the page that opened this one (?back=…, a path on this
 *  site only), or the Coding Agent. */
export function useBackHref(): string {
  const [back, setBack] = useState(AGENT_PATH);
  useEffect(() => {
    const raw = new URLSearchParams(window.location.search).get("back") ?? "";
    if (raw.startsWith("/") && !raw.startsWith("//") && !raw.includes("\\")) setBack(raw);
  }, []);
  return back;
}

/** A link to one of these pages that comes back to the page it was opened from. */
export function pageHref(path: string): string {
  if (typeof window === "undefined") return path;
  const here = `${window.location.pathname}${window.location.search}`;
  return `${path}${path.includes("?") ? "&" : "?"}back=${encodeURIComponent(here)}`;
}

export function PageShell({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const back = useBackHref();
  const [current, setCurrent] = useState<string | undefined>(undefined);
  useEffect(() => {
    const page = window.location.pathname.replace(/^\/agent\/?/, "").split("/")[0];
    setCurrent(page || undefined);
  }, []);
  return (
    <AgentFrame
      sidebar={(fold) => (
        <AgentSidebar
          current={current}
          onFold={fold}
          onSignIn={() => window.location.assign(AGENT_PATH)}
        />
      )}
    >
      {(menu) => (
        <div className="h-full overflow-y-auto">
          <header className="agent-glass sticky top-0 z-20 border-b border-border pt-[env(safe-area-inset-top)]">
            <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-2.5 sm:px-6">
              <a
                href={back}
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[13px] text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
              >
                <ArrowLeft className="h-4 w-4" /> Back
              </a>
              <a
                href={AGENT_PATH}
                className={cn("ml-auto flex items-center gap-2", menu.visible && "lg:hidden")}
                aria-label="DevStation Coding Agent"
              >
                <LogoMark className="h-6 w-6" />
                <span className="text-[13.5px] font-semibold">Coding Agent</span>
              </a>
            </div>
          </header>
          <main className="relative isolate mx-auto max-w-3xl px-4 pb-16 pt-8 sm:px-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <span className="agent-label">Coding Agent</span>
                <h1 className="mt-1 text-[24px] font-semibold tracking-[-0.02em]">{title}</h1>
                {description && (
                  <p className="mt-1 max-w-xl text-[13.5px] leading-5 text-muted-foreground">
                    {description}
                  </p>
                )}
              </div>
              {actions}
            </div>
            <div className="mt-6">{children}</div>
          </main>
        </div>
      )}
    </AgentFrame>
  );
}
