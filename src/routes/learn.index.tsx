import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect } from "react";
import { ArrowRight, CheckCircle2, Clock, GraduationCap, ListChecks } from "lucide-react";
import { TUTORIALS } from "@/lib/tutorials/content";
import { useTutorialProgress } from "@/lib/tutorials/progress";
import { cn } from "@/lib/utils";

// The tutorial list: short, checked lessons that end with a contract live on
// QIE Testnet.

export const Route = createFileRoute("/learn/")({
  head: () => ({
    meta: [
      { title: "Learn by building: DevStation" },
      {
        name: "description",
        content:
          "Short guided tutorials for QIE: write a contract step by step with AI explanations and quick checks, then deploy it on QIE Testnet.",
      },
    ],
  }),
  component: Learn,
});

function Learn() {
  const { hydrated, hydrate, all } = useTutorialProgress();
  useEffect(() => hydrate(), [hydrate]);

  return (
    <div className="mx-auto max-w-4xl px-5 py-10 md:px-8 md:py-14">
      <p className="font-mono text-[11px] uppercase tracking-wider text-meta">Learn by building</p>
      <h1 className="mt-2 flex items-center gap-2 font-mono text-2xl font-semibold text-foreground md:text-3xl">
        <GraduationCap className="h-7 w-7 text-primary" /> Tutorials
      </h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        Each one is a few short steps in the editor. The AI explains the code line by line, a quick
        question checks you got it, and every tutorial ends with your contract live on QIE Testnet.
      </p>

      <div className="mt-8 grid gap-3 md:grid-cols-2">
        {TUTORIALS.map((t) => {
          const done = hydrated ? (all[t.id]?.done.length ?? 0) : 0;
          const finished = done >= t.steps.length;
          return (
            <Link
              key={t.id}
              to="/learn/$tutorialId"
              params={{ tutorialId: t.id }}
              className="group flex flex-col rounded border border-border bg-surface p-4 transition hover:border-primary/60 hover:bg-surface-2"
            >
              <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-meta">
                <span>{t.level}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" /> {t.minutes} min
                </span>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  <ListChecks className="h-3 w-3" /> {t.steps.length} steps
                </span>
                {finished && (
                  <span className="ml-auto inline-flex items-center gap-1 text-success">
                    <CheckCircle2 className="h-3 w-3" /> Done
                  </span>
                )}
              </div>
              <span className="mt-2 font-mono text-sm font-semibold text-foreground">
                {t.title}
              </span>
              <span className="mt-1 flex-1 text-xs leading-relaxed text-muted-foreground">
                {t.summary}
              </span>
              <div className="mt-3 h-1 overflow-hidden rounded bg-surface-2">
                <div
                  className={cn("h-full rounded", finished ? "bg-success" : "bg-primary")}
                  style={{ width: `${(done / t.steps.length) * 100}%` }}
                />
              </div>
              <span className="mt-3 inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-primary">
                {finished ? "Open again" : done > 0 ? `Continue: step ${done + 1}` : "Start"}
                <ArrowRight className="h-3 w-3 transition group-hover:translate-x-0.5" />
              </span>
            </Link>
          );
        })}
      </div>

      <p className="mt-8 text-xs text-muted-foreground">
        Coming next: Sign in with QIE ID and taking payments with a QIE ID, once QIE&apos;s sign-in
        sandbox is available.
      </p>
    </div>
  );
}
