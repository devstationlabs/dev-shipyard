import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { format, formatDistanceToNow } from "date-fns";
import {
  AppWindow,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Boxes,
  Crown,
  ExternalLink,
  RefreshCw,
  Rocket,
  Search,
  Sparkles,
  Trophy,
  Users,
  X,
} from "lucide-react";
import { BuilderName, Identicon } from "@/components/builder/BuilderName";
import { getLeaderboard } from "@/lib/api/profile.functions";
import { qieMainnet, qieTestnet } from "@/lib/chains";
import type { BoardEntry } from "@/lib/leaderboard";
import { TIER_LABEL, type Tier } from "@/lib/reputation";
import {
  appHost,
  canFramePreview,
  combineBoards,
  coverFor,
  filterApps,
  monogram,
  showcaseStats,
  sortApps,
  spotlightApp,
  type AppSort,
  type ShowcaseApp,
} from "@/lib/showcase";
import { APPS_DOMAIN, CONSOLE_ORIGIN, docsHref } from "@/lib/site-hosts";
import { cn } from "@/lib/utils";

// What has been built with DevStation: live apps their builders chose to show
// (records/apps.server), and the builders themselves, ranked across both QIE
// networks by the leaderboard's own formula.
//
// Layout, top to bottom: a hero with the live figures and the two ways in
// (publish, leaderboard); the newest app as a spotlight; every other app as a
// searchable, sortable card grid; the top three builders on a podium and the
// next ones as a ranked list; and a closing call to publish.

export const Route = createFileRoute("/showcase")({
  head: () => ({
    meta: [
      { title: "Showcase: DevStation" },
      {
        name: "description",
        content: "Live apps built with DevStation on QIE, and the builders behind them.",
      },
    ],
  }),
  component: ShowcasePage,
});

/** Builders shown on the page: three on the podium, the rest in the list. */
const BUILDERS_SHOWN = 15;
const PUBLISH_TO = "/launchkit/apps";

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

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

  const builders = useQuery({
    queryKey: ["showcase-builders"],
    staleTime: 60_000,
    retry: 1,
    queryFn: async () => {
      const boards = await Promise.all(
        [qieTestnet.id, qieMainnet.id].map((chainId) =>
          getLeaderboard({ data: { chainId, limit: 100 } }).catch(() => null),
        ),
      );
      const read = boards.flatMap((b) => (b?.available ? [b.entries] : []));
      // Neither network answered: say so, rather than show an empty board.
      if (read.length === 0) throw new Error("Rankings are unavailable right now.");
      return combineBoards(read);
    },
  });

  const stats = showcaseStats(apps.data, builders.data);

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-10 px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:space-y-14">
      <Hero
        stats={stats}
        appsLoading={apps.isLoading}
        buildersLoading={builders.isLoading}
        appsFailed={apps.isError}
        buildersFailed={builders.isError}
      />
      <AppsSection
        apps={apps.data}
        loading={apps.isLoading}
        error={apps.error}
        retrying={apps.isFetching}
        onRetry={() => void apps.refetch()}
      />
      <BuildersSection
        builders={builders.data}
        loading={builders.isLoading}
        error={builders.error}
        retrying={builders.isFetching}
        onRetry={() => void builders.refetch()}
      />
      <CtaBand />
    </div>
  );
}

// --- Hero --------------------------------------------------------------------

function Hero({
  stats,
  appsLoading,
  buildersLoading,
  appsFailed,
  buildersFailed,
}: {
  stats: ReturnType<typeof showcaseStats>;
  appsLoading: boolean;
  buildersLoading: boolean;
  appsFailed: boolean;
  buildersFailed: boolean;
}) {
  return (
    <section
      aria-labelledby="showcase-title"
      className="relative overflow-hidden rounded-xl border border-border bg-surface"
    >
      {/* A faint grid and an amber glow: decoration only. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.35]"
        style={{
          backgroundImage:
            "linear-gradient(to right, var(--border) 1px, transparent 1px), linear-gradient(to bottom, var(--border) 1px, transparent 1px)",
          backgroundSize: "32px 32px",
          maskImage: "radial-gradient(ellipse 80% 70% at 70% 0%, black 30%, transparent 75%)",
          WebkitMaskImage: "radial-gradient(ellipse 80% 70% at 70% 0%, black 30%, transparent 75%)",
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -right-24 -top-32 h-80 w-80 rounded-full bg-primary/20 blur-3xl"
      />
      <div className="relative grid gap-8 p-5 sm:p-8 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end lg:p-10">
        <div className="min-w-0 max-w-2xl">
          <p className="inline-flex items-center gap-2 rounded-full border border-border bg-background/60 px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
            <span className="relative flex h-1.5 w-1.5" aria-hidden>
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60 motion-reduce:hidden" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-success" />
            </span>
            Showcase · Built on QIE
          </p>
          <h1
            id="showcase-title"
            className="mt-4 text-3xl font-semibold tracking-tight text-foreground sm:text-4xl"
          >
            Made with <span className="text-primary">DevStation</span>
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
            Live apps shipped from DevStation, and the builders putting contracts on QIE.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <Link
              to={PUBLISH_TO}
              className={cn(
                "inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-primary-hover",
                focusRing,
              )}
            >
              <Rocket className="h-4 w-4" aria-hidden />
              Publish your app
            </Link>
            <Link
              to="/leaderboard"
              className={cn(
                "inline-flex items-center gap-2 rounded-md border border-border bg-background/60 px-4 py-2 text-sm font-medium text-foreground transition hover:border-primary/60 hover:text-primary",
                focusRing,
              )}
            >
              <Trophy className="h-4 w-4" aria-hidden />
              Leaderboard
            </Link>
          </div>
        </div>
        <dl className="grid grid-cols-3 gap-2 sm:gap-3 lg:w-[420px]">
          <Stat
            icon={AppWindow}
            label="Live apps"
            value={stats.apps}
            loading={appsLoading}
            failed={appsFailed}
          />
          <Stat
            icon={Users}
            label="Builders"
            value={stats.builders}
            loading={buildersLoading}
            failed={buildersFailed}
          />
          <Stat
            icon={Boxes}
            label="Contracts"
            value={stats.contracts}
            loading={buildersLoading}
            failed={buildersFailed}
          />
        </dl>
      </div>
    </section>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  loading,
  failed,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number | null;
  loading: boolean;
  failed: boolean;
}) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-background/70 p-3 backdrop-blur-sm sm:p-4">
      <dt className="flex items-center gap-1.5 truncate text-[11px] text-muted-foreground sm:text-xs">
        <Icon className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
        {label}
      </dt>
      <dd className="mt-2 text-xl font-semibold leading-none tabular-nums tracking-tight text-foreground sm:text-[28px]">
        {loading ? (
          <span className="block h-6 w-12 animate-pulse rounded bg-surface-2 sm:h-7" />
        ) : failed || value === null ? (
          <span className="text-meta" title="Could not be read">
            —
          </span>
        ) : (
          value.toLocaleString()
        )}
      </dd>
    </div>
  );
}

// --- Apps --------------------------------------------------------------------

function AppsSection({
  apps,
  loading,
  error,
  retrying,
  onRetry,
}: {
  apps: ShowcaseApp[] | undefined;
  loading: boolean;
  error: Error | null;
  retrying: boolean;
  onRetry: () => void;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<AppSort>("newest");
  const searchId = useId();

  const spotlight = useMemo(() => (apps ? spotlightApp(apps) : null), [apps]);
  const searching = query.trim().length > 0;
  const shown = useMemo(() => {
    if (!apps) return [];
    // The spotlight has its own place while browsing; a search covers every app.
    const pool = searching ? apps : apps.filter((a) => a.siteId !== spotlight?.siteId);
    return sortApps(filterApps(pool, query), sort);
  }, [apps, query, sort, searching, spotlight]);

  const total = apps?.length ?? 0;

  return (
    <section aria-labelledby="apps-title" className="space-y-5">
      <SectionHeading
        id="apps-title"
        eyebrow="Live apps"
        title="Apps people are using"
        note={
          apps && total > 0 ? `${total} live app${total === 1 ? "" : "s"}, newest first` : undefined
        }
      />

      {loading ? (
        <AppsSkeleton />
      ) : error ? (
        <ErrorState
          title="The showcase could not be loaded"
          detail={error.message}
          onRetry={onRetry}
          retrying={retrying}
        />
      ) : total === 0 ? (
        <AppsEmpty />
      ) : (
        <>
          {spotlight && !searching && <Spotlight app={spotlight} />}

          {total > 1 && (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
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
              <Chips
                label="Sort apps"
                value={sort}
                onChange={setSort}
                options={[
                  ["newest", "Newest"],
                  ["name", "A–Z"],
                ]}
              />
            </div>
          )}

          <p className="sr-only" aria-live="polite">
            {searching ? `${shown.length} app${shown.length === 1 ? "" : "s"} found` : ""}
          </p>

          {shown.length > 0 ? (
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {shown.map((a) => (
                <li key={a.siteId} className="min-w-0">
                  <AppCard app={a} />
                </li>
              ))}
            </ul>
          ) : searching ? (
            <div className="rounded-lg border border-dashed border-border px-6 py-12 text-center">
              <Search className="mx-auto h-5 w-5 text-meta" aria-hidden />
              <p className="mt-3 text-sm text-foreground">No apps match “{query.trim()}”</p>
              <button
                type="button"
                onClick={() => setQuery("")}
                className={cn("mt-3 text-sm text-primary hover:underline", focusRing)}
              >
                Clear search
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

/** Whether this page may frame published apps: only on the console itself. */
function useCanFrame(): (url: string) => boolean {
  const [origin, setOrigin] = useState<string | null>(null);
  useEffect(() => setOrigin(window.location.origin), []);
  return (url) => canFramePreview(url, origin, CONSOLE_ORIGIN, APPS_DOMAIN);
}

/**
 * An app's picture: a generated cover, with the live app framed on top of it
 * where that is allowed. The frame is sandboxed (scripts, no same-origin, no
 * forms or popups), lazy, inert to the pointer and out of the tab order: it is
 * a picture of the app, and the card around it is the link.
 */
function AppPreview({
  app,
  scale,
  className,
}: {
  app: ShowcaseApp;
  /** How far the frame is shrunk: 0.25 renders it at four times the card. */
  scale: number;
  className?: string;
}) {
  const canFrame = useCanFrame()(app.url);
  const [loaded, setLoaded] = useState(false);
  const { hueA, hueB, angle } = coverFor(app.siteId || app.url);
  const host = appHost(app.url);
  const size = `${100 / scale}%`;

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-lg border border-border bg-background",
        className,
      )}
    >
      {/* Window chrome, so a cover and a live frame read the same way. */}
      <div className="flex h-7 items-center gap-1.5 border-b border-border bg-surface-2 px-3">
        <span className="h-2 w-2 rounded-full bg-meta/50" aria-hidden />
        <span className="h-2 w-2 rounded-full bg-meta/50" aria-hidden />
        <span className="h-2 w-2 rounded-full bg-meta/50" aria-hidden />
        <span className="ml-2 min-w-0 truncate rounded bg-background/70 px-2 py-0.5 font-mono text-[10px] text-meta">
          {host}
        </span>
      </div>
      <div className="relative aspect-[16/10]">
        <div
          role="img"
          aria-label={`${app.name} cover`}
          className="absolute inset-0 flex items-center justify-center"
          style={{
            background: `linear-gradient(${angle}deg, hsl(${hueA} 45% 16%), hsl(${hueB} 55% 28%))`,
          }}
        >
          <div
            aria-hidden
            className="absolute inset-0 opacity-30"
            style={{
              backgroundImage:
                "radial-gradient(circle at 1px 1px, rgba(255,255,255,0.35) 1px, transparent 0)",
              backgroundSize: "18px 18px",
            }}
          />
          <div
            aria-hidden
            className="absolute -bottom-10 -right-10 h-40 w-40 rounded-full blur-2xl"
            style={{ background: `hsl(${hueB} 75% 55% / 0.35)` }}
          />
          <span
            aria-hidden
            className="relative font-mono text-4xl font-bold tracking-tight text-white/90 drop-shadow-sm sm:text-5xl"
          >
            {monogram(app.name)}
          </span>
        </div>
        {canFrame && (
          <iframe
            src={app.url}
            title={`Live preview of ${app.name}`}
            sandbox="allow-scripts"
            loading="lazy"
            referrerPolicy="no-referrer"
            tabIndex={-1}
            aria-hidden
            onLoad={() => setLoaded(true)}
            className={cn(
              "pointer-events-none absolute left-0 top-0 origin-top-left border-0 bg-white transition-opacity duration-500",
              loaded ? "opacity-100" : "opacity-0",
            )}
            style={{ width: size, height: size, transform: `scale(${scale})` }}
          />
        )}
      </div>
    </div>
  );
}

function Updated({ at }: { at: number }) {
  if (!Number.isFinite(at) || at <= 0) return null;
  const date = new Date(at);
  return (
    <time dateTime={date.toISOString()} title={format(date, "PPpp")}>
      Updated {formatDistanceToNow(date, { addSuffix: true })}
    </time>
  );
}

function Spotlight({ app }: { app: ShowcaseApp }) {
  return (
    <article
      aria-labelledby="spotlight-title"
      className="grid overflow-hidden rounded-xl border border-border bg-surface lg:grid-cols-5"
    >
      <a
        href={app.url}
        target="_blank"
        rel="noopener noreferrer"
        tabIndex={-1}
        aria-hidden
        className="group block p-3 sm:p-4 lg:col-span-3"
      >
        <AppPreview app={app} scale={0.5} className="transition group-hover:border-primary/50" />
      </a>
      <div className="flex min-w-0 flex-col justify-center gap-4 border-t border-border p-5 sm:p-6 lg:col-span-2 lg:border-l lg:border-t-0 lg:p-8">
        <p className="inline-flex w-fit items-center gap-1.5 rounded-full bg-primary/15 px-2.5 py-1 font-mono text-[10.5px] uppercase tracking-wider text-primary">
          <Sparkles className="h-3 w-3" aria-hidden />
          Spotlight · Latest launch
        </p>
        <div className="min-w-0">
          <h3
            id="spotlight-title"
            className="break-words text-2xl font-semibold tracking-tight text-foreground sm:text-3xl"
          >
            {app.name}
          </h3>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground sm:text-base">
            {app.tagline || "A live app published from DevStation."}
          </p>
        </div>
        <dl className="grid gap-2 text-sm">
          <div className="flex min-w-0 items-center gap-2">
            <dt className="w-20 shrink-0 text-meta">Builder</dt>
            <dd className="min-w-0 text-foreground">
              <BuilderName address={app.owner} avatar className="hover:text-primary" />
            </dd>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <dt className="w-20 shrink-0 text-meta">Address</dt>
            <dd className="min-w-0 truncate font-mono text-xs text-muted-foreground">
              {appHost(app.url)}
            </dd>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <dt className="w-20 shrink-0 text-meta">Activity</dt>
            <dd className="text-xs text-muted-foreground">
              <Updated at={app.updatedAt} />
            </dd>
          </div>
        </dl>
        <div className="flex flex-wrap gap-2">
          <a
            href={app.url}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              "inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-primary-hover",
              focusRing,
            )}
          >
            Open app
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
          <Link
            to="/dev/$address"
            params={{ address: app.owner }}
            className={cn(
              "inline-flex items-center gap-2 rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:border-primary/60 hover:text-primary",
              focusRing,
            )}
          >
            Builder profile
          </Link>
        </div>
      </div>
    </article>
  );
}

function AppCard({ app }: { app: ShowcaseApp }) {
  return (
    <article className="group relative flex h-full flex-col rounded-xl border border-border bg-surface p-3 transition hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-lg hover:shadow-black/20 motion-reduce:transform-none">
      <AppPreview app={app} scale={0.25} />
      <div className="flex min-w-0 flex-1 flex-col px-1 pb-1 pt-3">
        <div className="flex min-w-0 items-start justify-between gap-2">
          <h3 className="min-w-0 truncate text-base font-semibold text-foreground">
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
          </h3>
          <ArrowUpRight
            className="mt-0.5 h-4 w-4 shrink-0 text-meta transition group-hover:text-primary"
            aria-hidden
          />
        </div>
        <p
          className="mt-1 line-clamp-2 min-h-[2.5rem] text-sm text-muted-foreground"
          title={app.tagline}
        >
          {app.tagline || <span className="text-meta">No tagline yet.</span>}
        </p>
        <div className="mt-3 flex min-w-0 items-center justify-between gap-3 border-t border-border pt-3 text-xs">
          {/* Above the card's link, so the builder opens their own page. */}
          <span className="relative z-10 min-w-0 text-foreground">
            <BuilderName address={app.owner} avatar className="hover:text-primary" />
          </span>
          <span className="shrink-0 text-meta">
            <Updated at={app.updatedAt} />
          </span>
        </div>
        <p className="mt-1.5 truncate font-mono text-[10.5px] text-meta">{appHost(app.url)}</p>
      </div>
    </article>
  );
}

function AppsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading apps" className="space-y-5">
      <div className="grid gap-4 rounded-xl border border-border bg-surface p-4 lg:grid-cols-5">
        <div className="aspect-[16/10] animate-pulse rounded-lg bg-surface-2 lg:col-span-3" />
        <div className="space-y-3 lg:col-span-2 lg:p-4">
          <div className="h-5 w-32 animate-pulse rounded-full bg-surface-2" />
          <div className="h-8 w-3/4 animate-pulse rounded bg-surface-2" />
          <div className="h-4 w-full animate-pulse rounded bg-surface-2" />
          <div className="h-4 w-2/3 animate-pulse rounded bg-surface-2" />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="rounded-xl border border-border bg-surface p-3">
            <div className="aspect-[16/11] animate-pulse rounded-lg bg-surface-2" />
            <div className="mt-3 h-4 w-1/2 animate-pulse rounded bg-surface-2" />
            <div className="mt-2 h-3 w-5/6 animate-pulse rounded bg-surface-2" />
          </div>
        ))}
      </div>
    </div>
  );
}

function AppsEmpty() {
  return (
    <div className="relative overflow-hidden rounded-xl border border-dashed border-border bg-surface px-6 py-12 text-center sm:py-16">
      {/* Three blank cards fanned out: the shape of what is coming. */}
      <div aria-hidden className="relative mx-auto h-24 w-48">
        {[-10, 0, 10].map((deg, i) => (
          <div
            key={deg}
            className={cn(
              "absolute left-1/2 top-0 h-24 w-36 -translate-x-1/2 rounded-lg border border-border bg-surface-2",
              i === 1 && "z-10 border-primary/50 bg-background",
            )}
            style={{ transform: `translateX(-50%) rotate(${deg}deg)`, transformOrigin: "bottom" }}
          >
            {i === 1 && (
              <Rocket className="absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 text-primary" />
            )}
          </div>
        ))}
      </div>
      <h3 className="mt-6 text-lg font-semibold text-foreground">Your app could be first here</h3>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
        Publish an app from DevStation to its own {APPS_DOMAIN} address, then switch on “Show in the
        showcase”.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Link
          to={PUBLISH_TO}
          className={cn(
            "inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-primary-hover",
            focusRing,
          )}
        >
          <Rocket className="h-4 w-4" aria-hidden />
          Publish your app
        </Link>
        <a
          href={docsHref("/docs/apps")}
          className={cn(
            "inline-flex items-center gap-2 rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:border-primary/60 hover:text-primary",
            focusRing,
          )}
        >
          <BookOpen className="h-4 w-4" aria-hidden />
          How publishing works
        </a>
      </div>
    </div>
  );
}

// --- Builders ----------------------------------------------------------------

const TIER_STYLE: Record<Tier, string> = {
  newcomer: "border-border text-muted-foreground",
  builder: "border-info/40 bg-info/10 text-info",
  regular: "border-success/40 bg-success/10 text-success",
  veteran: "border-primary/50 bg-primary/10 text-primary",
};

function TierBadge({ tier }: { tier: Tier }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider",
        TIER_STYLE[tier],
      )}
    >
      {TIER_LABEL[tier]}
    </span>
  );
}

function BuildersSection({
  builders,
  loading,
  error,
  retrying,
  onRetry,
}: {
  builders: BoardEntry[] | undefined;
  loading: boolean;
  error: Error | null;
  retrying: boolean;
  onRetry: () => void;
}) {
  const top = builders?.slice(0, 3) ?? [];
  const rest = builders?.slice(3, BUILDERS_SHOWN) ?? [];
  const more = Math.max(0, (builders?.length ?? 0) - BUILDERS_SHOWN);

  return (
    <section aria-labelledby="builders-title" className="space-y-5">
      <SectionHeading
        id="builders-title"
        eyebrow="Builders"
        title="Top builders on QIE"
        note="Ranked across Testnet and Mainnet by the leaderboard's points"
        action={
          <Link
            to="/leaderboard"
            className={cn(
              "inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline",
              focusRing,
            )}
          >
            Full leaderboard <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        }
      />

      {loading ? (
        <BuildersSkeleton />
      ) : error ? (
        <ErrorState
          title="Rankings could not be loaded"
          detail={error.message}
          onRetry={onRetry}
          retrying={retrying}
        />
      ) : !builders || builders.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-6 py-12 text-center">
          <Trophy className="mx-auto h-6 w-6 text-meta" aria-hidden />
          <h3 className="mt-3 text-base font-semibold text-foreground">The podium is empty</h3>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
            Deploy a contract or publish an app from DevStation to take the first spot.
          </p>
        </div>
      ) : (
        <>
          <ol className="grid gap-3 md:grid-cols-3 md:items-end" aria-label="Top three builders">
            {top.map((b, i) => (
              <li
                key={b.address}
                // On wide screens: second, first, third, the first raised.
                className={cn(
                  "min-w-0",
                  i === 0 ? "md:order-2" : i === 1 ? "md:order-1" : "md:order-3",
                )}
              >
                <PodiumCard builder={b} place={i + 1} />
              </li>
            ))}
          </ol>

          {rest.length > 0 && <RankedList builders={rest} />}

          {more > 0 && (
            <p className="text-center text-sm text-muted-foreground">
              And {more.toLocaleString()} more builder{more === 1 ? "" : "s"} on the{" "}
              <Link to="/leaderboard" className={cn("text-primary hover:underline", focusRing)}>
                leaderboard
              </Link>
              .
            </p>
          )}
        </>
      )}
    </section>
  );
}

const PLACE_STYLE: Record<number, { ring: string; medal: string }> = {
  1: {
    ring: "border-primary/60 shadow-[0_0_0_1px_var(--primary),0_20px_50px_-20px_var(--primary)]",
    medal: "bg-primary text-primary-foreground",
  },
  2: {
    ring: "border-border",
    medal: "bg-muted-foreground/80 text-background",
  },
  3: { ring: "border-border", medal: "bg-warning/70 text-background" },
};

function PodiumCard({ builder: b, place }: { builder: BoardEntry; place: number }) {
  const style = PLACE_STYLE[place] ?? PLACE_STYLE[3];
  const first = place === 1;
  return (
    <Link
      to="/dev/$address"
      params={{ address: b.address }}
      className={cn(
        // Small screens: one compact row. Wide screens: a podium column.
        "group relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 overflow-hidden rounded-xl border bg-surface p-4 text-left transition hover:border-primary/60",
        "md:flex md:flex-col md:items-center md:gap-0 md:px-4 md:text-center",
        first ? "md:pb-8 md:pt-10" : "md:pb-5 md:pt-6",
        style.ring,
        focusRing,
      )}
    >
      {first && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 w-40 bg-gradient-to-r from-primary/15 to-transparent md:inset-x-0 md:bottom-auto md:top-0 md:h-24 md:w-auto md:bg-gradient-to-b"
        />
      )}
      <span className="sr-only">Rank {b.rank}: </span>
      <span className="relative">
        <Identicon address={b.address} size={first ? 64 : 52} className="ring-2 ring-background" />
        <span
          aria-hidden
          className={cn(
            "absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full font-mono text-[11px] font-bold ring-2 ring-surface",
            style.medal,
          )}
        >
          {first ? <Crown className="h-3.5 w-3.5" /> : b.rank}
        </span>
      </span>
      <span className="relative flex min-w-0 flex-col md:mt-3 md:w-full md:items-center">
        <span className="flex min-w-0 text-base font-semibold text-foreground group-hover:text-primary md:justify-center">
          <BuilderName address={b.address} link={false} />
        </span>
        <span className="mt-1.5">
          <TierBadge tier={b.tier} />
        </span>
        <span className="mt-1.5 truncate text-[11px] text-meta md:hidden">
          {plural(b.counts.contracts, "contract")} · {plural(b.counts.apps, "app")} ·{" "}
          {plural(b.counts.listings, "listing")}
        </span>
      </span>
      <span className="relative text-right text-2xl font-semibold tabular-nums tracking-tight text-foreground md:mt-4 md:text-center md:text-3xl">
        {b.points.toLocaleString()}
        <span className="ml-1 text-xs font-normal text-meta">pts</span>
      </span>
      <span className="relative mt-4 hidden w-full grid-cols-3 divide-x divide-border rounded-lg border border-border bg-background/50 py-2 text-xs md:grid">
        <MiniStat label="Contracts" value={b.counts.contracts} />
        <MiniStat label="Apps" value={b.counts.apps} />
        <MiniStat label="Listings" value={b.counts.listings} />
      </span>
    </Link>
  );
}

function MiniStat({ label, value }: { label: string; value: number }) {
  return (
    <span className="flex min-w-0 flex-col items-center gap-0.5">
      <span className="font-semibold tabular-nums text-foreground">{value.toLocaleString()}</span>
      <span className="truncate text-[10.5px] text-meta">{label}</span>
    </span>
  );
}

function RankedList({ builders }: { builders: BoardEntry[] }) {
  const cols =
    "grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[2.5rem_minmax(0,1fr)_6.5rem_5rem_4rem_5rem]";
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      <div
        aria-hidden
        className={cn(
          cols,
          "border-b border-border bg-surface-2 px-4 py-2 font-mono text-[10.5px] uppercase tracking-wider text-meta",
        )}
      >
        <span>#</span>
        <span>Builder</span>
        <span className="hidden sm:block">Tier</span>
        <span className="hidden text-right sm:block">Contracts</span>
        <span className="hidden text-right sm:block">Apps</span>
        <span className="text-right">Points</span>
      </div>
      <ol start={4} aria-label="Builders ranked 4 and below">
        {builders.map((b) => (
          <li key={b.address} className="border-b border-border last:border-0">
            <Link
              to="/dev/$address"
              params={{ address: b.address }}
              className={cn(
                cols,
                "px-4 py-3 text-sm transition hover:bg-surface-2/70 focus-visible:bg-surface-2/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              )}
            >
              <span className="font-mono text-xs tabular-nums text-meta">
                <span className="sr-only">Rank </span>
                {b.rank}
              </span>
              <span className="flex min-w-0 items-center gap-2.5">
                <Identicon address={b.address} size={28} />
                <span className="flex min-w-0 flex-col">
                  <span className="min-w-0 font-medium text-foreground">
                    <BuilderName address={b.address} link={false} />
                  </span>
                  {/* Small screens: tier and counts under the name. */}
                  <span className="mt-0.5 flex items-center gap-2 text-[11px] text-meta sm:hidden">
                    <span>{TIER_LABEL[b.tier]}</span>
                    <span aria-hidden>·</span>
                    <span>
                      {plural(b.counts.contracts, "contract")} · {plural(b.counts.apps, "app")}
                    </span>
                  </span>
                </span>
              </span>
              <span className="hidden sm:block">
                <TierBadge tier={b.tier} />
              </span>
              <span className="hidden text-right tabular-nums text-muted-foreground sm:block">
                {b.counts.contracts || <span className="text-meta">·</span>}
                <span className="sr-only"> contracts</span>
              </span>
              <span className="hidden text-right tabular-nums text-muted-foreground sm:block">
                {b.counts.apps || <span className="text-meta">·</span>}
                <span className="sr-only"> apps</span>
              </span>
              <span className="text-right font-semibold tabular-nums text-foreground">
                {b.points.toLocaleString()}
                <span className="sr-only"> points</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </div>
  );
}

function BuildersSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading builders" className="space-y-5">
      <div className="grid gap-3 md:grid-cols-3 md:items-end">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className={cn(
              "flex flex-col items-center rounded-xl border border-border bg-surface px-4 py-6",
              i === 1 && "md:py-10",
            )}
          >
            <div className="h-14 w-14 animate-pulse rounded-full bg-surface-2" />
            <div className="mt-3 h-4 w-28 animate-pulse rounded bg-surface-2" />
            <div className="mt-3 h-7 w-16 animate-pulse rounded bg-surface-2" />
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-border bg-surface">
        {Array.from({ length: 5 }, (_, i) => (
          <div
            key={i}
            className="flex items-center gap-3 border-b border-border px-4 py-3 last:border-0"
          >
            <div className="h-3 w-4 animate-pulse rounded bg-surface-2" />
            <div className="h-7 w-7 animate-pulse rounded-full bg-surface-2" />
            <div className="h-3.5 w-40 animate-pulse rounded bg-surface-2" />
            <div className="ml-auto h-3.5 w-10 animate-pulse rounded bg-surface-2" />
          </div>
        ))}
      </div>
    </div>
  );
}

// --- Shared pieces -----------------------------------------------------------

function SectionHeading({
  id,
  eyebrow,
  title,
  note,
  action,
}: {
  id: string;
  eyebrow: string;
  title: string;
  note?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <p className="font-mono text-[10.5px] uppercase tracking-wider text-primary">{eyebrow}</p>
        <h2
          id={id}
          className="mt-1 text-xl font-semibold tracking-tight text-foreground sm:text-2xl"
        >
          {title}
        </h2>
        {note && <p className="mt-1 text-sm text-muted-foreground">{note}</p>}
      </div>
      {action}
    </div>
  );
}

function Chips<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<[T, string]>;
  onChange: (v: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex w-fit items-center gap-1 rounded-md border border-border bg-surface p-1"
    >
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={cn(
            "rounded px-3 py-1 text-xs font-medium transition",
            value === v
              ? "bg-primary/15 text-primary"
              : "text-muted-foreground hover:text-foreground",
            focusRing,
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function ErrorState({
  title,
  detail,
  onRetry,
  retrying,
}: {
  title: string;
  detail?: string;
  onRetry: () => void;
  retrying: boolean;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center rounded-xl border border-danger/30 bg-danger/5 px-6 py-10 text-center"
    >
      <p className="text-sm font-medium text-foreground">{title}</p>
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

function CtaBand() {
  return (
    <section
      aria-labelledby="cta-title"
      className="relative overflow-hidden rounded-xl border border-primary/30 bg-gradient-to-br from-primary/15 via-surface to-surface px-5 py-8 sm:px-8 sm:py-10"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-24 -left-16 h-64 w-64 rounded-full bg-primary/15 blur-3xl"
      />
      <div className="relative flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
        <div className="max-w-xl">
          <h2
            id="cta-title"
            className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl"
          >
            Built something on QIE?
          </h2>
          <p className="mt-2 text-sm text-muted-foreground sm:text-base">
            Publish it from DevStation and put it in front of every builder who opens this page.
            Published apps also earn leaderboard points.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to={PUBLISH_TO}
            className={cn(
              "inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-primary-hover",
              focusRing,
            )}
          >
            <Rocket className="h-4 w-4" aria-hidden />
            Publish your app
          </Link>
          <Link
            to="/launchkit/templates"
            className={cn(
              "inline-flex items-center gap-2 rounded-md border border-border bg-background/60 px-4 py-2 text-sm font-medium text-foreground transition hover:border-primary/60 hover:text-primary",
              focusRing,
            )}
          >
            Start from a template
          </Link>
        </div>
      </div>
    </section>
  );
}
