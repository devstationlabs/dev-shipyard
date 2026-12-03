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
          <header className="sticky top-0 z-20 border-b border-border bg-background pt-[env(safe-area-inset-top)]">
            <div className="mx-auto flex h-[60px] max-w-3xl items-center gap-3 px-4 sm:px-6">
              <a
                href={back}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13.5px] font-medium text-muted-foreground transition hover:bg-surface-2 hover:text-foreground"
              >
                <ArrowLeft className="h-4 w-4" /> Back
              </a>
              <a
                href={AGENT_PATH}
                className={cn("ml-auto flex items-center gap-2", menu.visible && "lg:hidden")}
                aria-label="DevStation Roots"
              >
                <LogoMark className="h-6 w-6" />
                <span className="text-[15px] font-medium">DevStation Roots</span>
              </a>
            </div>
          </header>
          <main className="relative isolate mx-auto max-w-3xl px-4 pb-16 pt-10 sm:px-6 sm:pt-14">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="agent-tagline">DevStation Roots</p>
                <h1 className="agent-display mt-3 text-[32px] sm:text-[40px]">{title}</h1>
                {description && (
                  <p className="mt-3 max-w-xl text-[15px] leading-6 text-muted-foreground">
                    {description}
                  </p>
                )}
              </div>
              {actions}
            </div>
            <div className="mt-8">{children}</div>
          </main>
        </div>
      )}
    </AgentFrame>
  );
}
