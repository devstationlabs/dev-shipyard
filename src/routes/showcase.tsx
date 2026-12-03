import { createFileRoute, Link } from "@tanstack/react-router";
import { useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, RefreshCw, Rocket, Search, X } from "lucide-react";
import { BuilderName } from "@/components/builder/BuilderName";
import { coverFor, filterApps, monogram, sortApps, type ShowcaseApp } from "@/lib/showcase";
import { cn } from "@/lib/utils";

// Live apps their builders chose to show (records/apps.server), newest first.
// Rankings live on /leaderboard; this page is only the apps.

export const Route = createFileRoute("/showcase")({
  head: () => ({
    meta: [
      { title: "Showcase: DevStation" },
      { name: "description", content: "Live apps built with DevStation on QIE." },
    ],
  }),
  component: ShowcasePage,
});

const PUBLISH_TO = "/launchkit/apps";
/** Below this many apps a search box is clutter. */
const SEARCH_FROM = 7;

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

function ShowcasePage() {
  const apps = useQuery({
    queryKey: ["showcase-apps"],
    staleTime: 60_000,
    retry: 1,
    queryFn: async (): Promise<ShowcaseApp[]> => {
      const res = await fetch("/api/showcase");
      const body = (await res.json().catch(() => null)) as {
        apps?: ShowcaseApp[];
        message?: string;
      } | null;
      if (!res.ok) throw new Error(body?.message ?? "The showcase did not answer.");
      return body?.apps ?? [];
    },
  });

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
      <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
            Showcase
          </h1>
          <p className="mt-2 text-sm text-muted-foreground sm:text-base">
            Live apps built with DevStation.
          </p>
        </div>
        <PublishButton className="self-start sm:self-auto" />
      </header>

      <div className="mt-10 sm:mt-12">
        {apps.isLoading ? (
          <AppsSkeleton />
        ) : apps.isError ? (
          <ErrorState
            detail={apps.error.message}
            retrying={apps.isFetching}
            onRetry={() => void apps.refetch()}
          />
        ) : (apps.data ?? []).length === 0 ? (
          <AppsEmpty />
        ) : (
          <AppGrid apps={apps.data ?? []} />
        )}
      </div>
    </div>
  );
}

function PublishButton({ className }: { className?: string }) {
  return (
    <Link
      to={PUBLISH_TO}
      className={cn(
        "inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-primary-hover",
        focusRing,
        className,
      )}
    >
      <Rocket className="h-4 w-4" aria-hidden />
      Publish your app
    </Link>
  );
}

function AppGrid({ apps }: { apps: ShowcaseApp[] }) {
  const [query, setQuery] = useState("");
  const searchId = useId();
  const searching = query.trim().length > 0;
  const shown = useMemo(() => sortApps(filterApps(apps, query), "newest"), [apps, query]);

  return (
    <section aria-label="Live apps" className="space-y-6">
      {apps.length >= SEARCH_FROM && (
        <div className="relative w-full sm:max-w-xs">
          <label htmlFor={searchId} className="sr-only">
            Search apps
          </label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-meta"
            aria-hidden
          />
          <input
            id={searchId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search apps"
            className={cn(
              "h-9 w-full rounded-md border border-border bg-surface pl-9 pr-9 text-sm text-foreground placeholder:text-meta",
              "focus-visible:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
              "[&::-webkit-search-cancel-button]:hidden",
            )}
          />
          {searching && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className={cn(
                "absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-meta hover:text-foreground",
                focusRing,
              )}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      <p className="sr-only" aria-live="polite">
        {searching ? `${shown.length} app${shown.length === 1 ? "" : "s"} found` : ""}
      </p>

      {shown.length > 0 ? (
        <ul className="grid grid-cols-3 gap-x-3 gap-y-6 sm:gap-x-5 sm:gap-y-8">
          {shown.map((a) => (
            <li key={a.siteId} className="min-w-0">
              <AppCard app={a} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-16 text-center text-sm text-muted-foreground">
          No apps match “{query.trim()}”.{" "}
          <button
            type="button"
            onClick={() => setQuery("")}
            className={cn("text-primary hover:underline", focusRing)}
          >
            Clear search
          </button>
        </p>
      )}
    </section>
  );
}

/** A generated cover: the app's monogram on a gradient picked from its id. */
function Cover({ app }: { app: ShowcaseApp }) {
  const { hueA, hueB, angle } = coverFor(app.siteId || app.url);
  return (
    <div
      aria-hidden
      className="relative flex aspect-square items-center justify-center overflow-hidden rounded-xl border border-border transition group-hover:border-primary/50 sm:aspect-[16/9]"
      style={{
        background: `linear-gradient(${angle}deg, hsl(${hueA} 45% 16%), hsl(${hueB} 55% 28%))`,
      }}
    >
      <div
        className="absolute -bottom-8 -right-8 h-28 w-28 rounded-full blur-2xl"
        style={{ background: `hsl(${hueB} 75% 55% / 0.3)` }}
      />
      <span className="relative font-mono text-xl font-bold tracking-tight text-white/90 sm:text-3xl">
        {monogram(app.name)}
      </span>
    </div>
  );
}

function AppCard({ app }: { app: ShowcaseApp }) {
  return (
    <article className="group relative">
      <Cover app={app} />
      <div className="mt-2.5 flex min-w-0 items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-foreground sm:text-base">
            {/* The whole card opens the app: this link's area covers it. */}
            <a
              href={app.url}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-sm after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
            >
              {app.name}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </h2>
          {app.tagline && (
            <p
              className="mt-0.5 hidden truncate text-sm text-muted-foreground sm:block"
              title={app.tagline}
            >
              {app.tagline}
            </p>
          )}
        </div>
        <ArrowUpRight
          className="mt-0.5 hidden h-4 w-4 shrink-0 text-meta transition group-hover:text-primary sm:block"
          aria-hidden
        />
      </div>
      {/* Above the card's link, so the builder opens their own page. */}
      <div className="relative z-10 mt-2 hidden w-fit text-xs text-muted-foreground sm:block">
        <BuilderName address={app.owner} avatar className="hover:text-primary" />
      </div>
    </article>
  );
}

function AppsSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading apps"
      className="grid grid-cols-3 gap-x-3 gap-y-6 sm:gap-x-5 sm:gap-y-8"
    >
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i}>
          <div className="aspect-square animate-pulse rounded-xl bg-surface-2 sm:aspect-[16/9]" />
          <div className="mt-3 h-4 w-1/2 animate-pulse rounded bg-surface-2" />
          <div className="mt-2 h-3 w-3/4 animate-pulse rounded bg-surface-2" />
        </div>
      ))}
    </div>
  );
}

function AppsEmpty() {
  return (
    <div className="flex flex-col items-center py-20 text-center">
      <p className="text-base font-medium text-foreground">No apps yet</p>
      <p className="mt-1 text-sm text-muted-foreground">Publish yours and it shows up here.</p>
      <PublishButton className="mt-6" />
    </div>
  );
}

function ErrorState({
  detail,
  onRetry,
  retrying,
}: {
  detail?: string;
  onRetry: () => void;
  retrying: boolean;
}) {
  return (
    <div role="alert" className="flex flex-col items-center py-20 text-center">
      <p className="text-sm font-medium text-foreground">The showcase could not be loaded</p>
      {detail && <p className="mt-1 max-w-md text-sm text-muted-foreground">{detail}</p>}
      <button
        type="button"
        onClick={onRetry}
        disabled={retrying}
        className={cn(
          "mt-4 inline-flex items-center gap-2 rounded-md border border-border bg-surface px-3 py-1.5 text-sm text-foreground transition hover:border-primary/60 hover:text-primary disabled:opacity-60",
          focusRing,
        )}
      >
        <RefreshCw className={cn("h-3.5 w-3.5", retrying && "animate-spin")} aria-hidden />
        {retrying ? "Retrying…" : "Try again"}
      </button>
    </div>
  );
}
