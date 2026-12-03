import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import {
  ArrowDown,
  ArrowRight,
  ChevronDown,
  LayoutGrid,
  List,
  Search,
  Sparkles,
  Store,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { KINDS, type ListingKind } from "@/lib/marketplace/listing";
import {
  BROWSE_LAYOUT_KEY,
  matchesNetwork,
  NETWORK_FILTERS,
  parseBrowseLayout,
  type BrowseLayout,
  type NetworkFilter,
} from "@/lib/marketplace/networks";
import { useCatalog, type CatalogItem } from "@/components/marketplace/catalog";
import {
  EmptyState,
  KIND_STYLE,
  ListingCard,
  ListingIcon,
  ListingRow,
  MarketNav,
} from "@/components/marketplace/ui";
import { Loading } from "@/components/shared/Loading";

// The marketplace's front page, laid out after the ToolStack directory
// template on Framer's marketplace: a centred hero over a cluster of listing
// icons, "Popular" cards with kind tabs, browse by category, the newest
// listings as rows, then every listing with its filters, and a closing
// call to sell.

const kinds = ["template", "app", "skill", "ui-kit"] as const;

const search = z.object({
  kind: z.enum(kinds).optional(),
  q: z.string().max(100).optional(),
  /** Which network's listings to show; all of them when absent. */
  network: z.enum(["mainnet", "testnet"]).optional(),
});

export const Route = createFileRoute("/launchkit/marketplace/")({
  validateSearch: search,
  head: () => ({
    meta: [
      { title: "Marketplace: DevStation" },
      {
        name: "description",
        content:
          "Contract templates, apps, agent skills and UI kits from builders on QIE. Buy with QIE or QUSDC, or sell your own.",
      },
    ],
  }),
  component: Browse,
});

type PriceFilter = "all" | "free" | "paid";
type CurrencyFilter = "all" | "QIE" | "QUSDC";
type Sort = "popular" | "newest" | "price-low" | "price-high";

/** What each kind holds, for its card under "Browse by category". */
const KIND_DETAIL: Record<ListingKind, string> = {
  template: "Solidity contracts you configure in a form and deploy to QIE in one step.",
  app: "Whole dApps, frontend and contracts, ready to publish under your own name.",
  skill: "Instructions and tools that teach the Coding Agent how to build on QIE.",
  "ui-kit": "Wallet, swap and dashboard components for QIE frontends.",
};

const LISTINGS_ID = "listings";

function popularity(item: CatalogItem) {
  return item.sales * 3 + item.tips * 2 + item.deploys + item.clones + item.downloads;
}

function scrollToListings() {
  document.getElementById(LISTINGS_ID)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** The list or the grid, remembered in this browser. Read after the first
 *  render, so the server and the client's first paint agree (both: the list). */
function useBrowseLayout(): [BrowseLayout, (next: BrowseLayout) => void] {
  const [layout, setLayout] = useState<BrowseLayout>("list");
  useEffect(() => {
    try {
      setLayout(parseBrowseLayout(localStorage.getItem(BROWSE_LAYOUT_KEY)));
    } catch {
      // Blocked storage: the list it is.
    }
  }, []);
  const choose = (next: BrowseLayout) => {
    setLayout(next);
    try {
      localStorage.setItem(BROWSE_LAYOUT_KEY, next);
    } catch {
      // Not remembered, but still switched.
    }
  };
  return [layout, choose];
}

function Browse() {
  const { kind, q, network: networkParam } = Route.useSearch();
  const navigate = useNavigate({ from: "/launchkit/marketplace/" });
  const { items, stats, loading, marketLive } = useCatalog();
  const network: NetworkFilter = networkParam ?? "all";

  const [query, setQuery] = useState(q ?? "");
  const [price, setPrice] = useState<PriceFilter>("all");
  const [currency, setCurrency] = useState<CurrencyFilter>("all");
  const [sort, setSort] = useState<Sort>("popular");
  const [layout, setLayout] = useBrowseLayout();
  // A shortlist to start, then ten at a time.
  const [limit, setLimit] = useState(FIRST_PAGE);

  const setKind = (next: ListingKind | undefined) =>
    void navigate({
      search: (prev: z.infer<typeof search>) => ({ ...prev, kind: next }),
      replace: true,
      resetScroll: false,
    });

  // In the address, so a link to "Testnet listings" can be shared.
  const setNetwork = (next: NetworkFilter) =>
    void navigate({
      search: (prev: z.infer<typeof search>) => ({
        ...prev,
        network: next === "all" ? undefined : next,
      }),
      replace: true,
      resetScroll: false,
    });

  // Arriving with a filter in the address (a shared link, a category link
  // elsewhere): go straight to the results.
  const arrivedFiltered = useRef(Boolean(kind || q || networkParam));
  useEffect(() => {
    if (!arrivedFiltered.current || items.length === 0) return;
    arrivedFiltered.current = false;
    scrollToListings();
  }, [items.length]);

  const filtered = useMemo(() => {
    const text = query.trim().toLowerCase();
    let list = items.filter((item) => {
      if (kind && item.kind !== kind) return false;
      if (!matchesNetwork(item.chainId, network)) return false;
      if (price === "free" && item.price !== 0n) return false;
      if (price === "paid" && item.price === 0n) return false;
      if (currency !== "all" && (item.price === 0n || item.currency !== currency)) return false;
      if (!text) return true;
      return (
        item.name.toLowerCase().includes(text) ||
        item.description.toLowerCase().includes(text) ||
        item.tags.some((t) => t.toLowerCase().includes(text)) ||
        (item.category ?? "").toLowerCase().includes(text)
      );
    });
    list = [...list].sort((a, b) => {
      if (a.featured !== b.featured) return a.featured ? -1 : 1;
      switch (sort) {
        case "newest":
          return b.createdAt - a.createdAt;
        case "price-low":
          return a.price === b.price ? 0 : a.price < b.price ? -1 : 1;
        case "price-high":
          return a.price === b.price ? 0 : a.price > b.price ? -1 : 1;
        default:
          return popularity(b) - popularity(a);
      }
    });
    return list;
  }, [items, kind, network, price, currency, query, sort]);
  const filterKey = `${query}|${kind ?? ""}|${network}|${price}|${currency}|${sort}`;
  useEffect(() => setLimit(FIRST_PAGE), [filterKey]);
  const shown = filtered.slice(0, limit);
  const more = filtered.length - shown.length;

  // Featured first, then by how much each is bought, deployed and cloned.
  const ranked = useMemo(
    () =>
      [...items].sort(
        (a, b) => Number(b.featured) - Number(a.featured) || popularity(b) - popularity(a),
      ),
    [items],
  );
  const newest = useMemo(
    () =>
      items
        .filter((i) => i.createdAt > 0)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 5),
    [items],
  );
  const countOf = (k: ListingKind) => items.filter((i) => i.kind === k).length;

  const filtering = Boolean(
    kind || query.trim() || network !== "all" || price !== "all" || currency !== "all",
  );
  const clearFilters = () => {
    setQuery("");
    setPrice("all");
    setCurrency("all");
    void navigate({ search: {}, replace: true, resetScroll: false });
  };

  const firstLoad = loading && items.length === 0;

  return (
    <div className="pb-10">
      <MarketNav active="browse" />

      <Hero
        ranked={ranked}
        latest={newest.find((i) => i.source === "market")}
        listings={stats.listings}
        creators={stats.creators}
        initialQuery={q ?? ""}
        onSearch={(text) => {
          setQuery(text);
          scrollToListings();
        }}
      />

      {firstLoad ? (
        <Loading label="Loading listings" />
      ) : (
        <>
          <Popular ranked={ranked} />

          <Section>
            <SectionHead
              title="Browse by category"
              sub="Four kinds of listing, each made for QIE."
            />
            <div className="mt-10 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
              {KINDS.map((k) => (
                <CategoryCard
                  key={k.kind}
                  kind={k.kind}
                  label={k.label}
                  count={countOf(k.kind)}
                  onOpen={() => {
                    setKind(k.kind);
                    scrollToListings();
                  }}
                />
              ))}
            </div>
          </Section>

          {newest.length > 0 && (
            <Section>
              <SectionHead
                title="Recently listed"
                sub="The newest listings from builders on QIE."
              />
              <div className="mt-10 space-y-2.5">
                {newest.map((item) => (
                  <ListingRow key={item.id} item={item} />
                ))}
              </div>
            </Section>
          )}

          <Section id={LISTINGS_ID} className="scroll-mt-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-[26px] font-semibold tracking-[-0.025em] text-foreground sm:text-[32px]">
                  All listings
                </h2>
                <p className="mt-1.5 text-[14px] text-muted-foreground">
                  {filtered.length} {filtered.length === 1 ? "listing" : "listings"}
                  {kind ? ` in ${KINDS.find((k) => k.kind === kind)?.label}` : ""}
                  {network !== "all" ? ` on ${network === "mainnet" ? "Mainnet" : "Testnet"}` : ""}
                  {!marketLive && " · community listings are not available right now"}
                </p>
              </div>
              {filtering && (
                <button
                  onClick={clearFilters}
                  className="rounded-full px-3 py-1.5 text-[13px] text-muted-foreground transition hover:text-primary"
                >
                  Clear filters
                </button>
              )}
            </div>

            {/* Kinds as the template's tab pills, with sort and layout beside them. */}
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <div className="-mx-4 flex min-w-0 max-w-[calc(100%+2rem)] gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:max-w-full sm:flex-wrap sm:px-0">
                <TabPill selected={!kind} onClick={() => setKind(undefined)}>
                  All
                </TabPill>
                {KINDS.map((k) => (
                  <TabPill
                    key={k.kind}
                    selected={kind === k.kind}
                    onClick={() => setKind(kind === k.kind ? undefined : k.kind)}
                  >
                    {k.label}
                    <span className="ml-1.5 tabular-nums opacity-60">{countOf(k.kind)}</span>
                  </TabPill>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <select
                    value={sort}
                    onChange={(e) => setSort(e.target.value as Sort)}
                    aria-label="Sort"
                    className="h-10 appearance-none rounded-full border border-border bg-surface pl-4 pr-9 text-[13px] text-foreground focus:border-primary/70 focus:outline-none"
                  >
                    <option value="popular">Most popular</option>
                    <option value="newest">Newest</option>
                    <option value="price-low">Price: low to high</option>
                    <option value="price-high">Price: high to low</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-meta" />
                </div>
                <Segmented
                  value={layout}
                  onChange={setLayout}
                  label="Layout"
                  icons
                  options={[
                    ["list", <List key="list" className="h-4 w-4" aria-label="List" />],
                    ["grid", <LayoutGrid key="grid" className="h-4 w-4" aria-label="Grid" />],
                  ]}
                />
              </div>
            </div>

            {/* Search and filters: one row on wide screens; the filters scroll on a phone. */}
            <div className="mt-3 flex flex-col gap-2 lg:flex-row lg:items-center">
              <div className="relative min-w-0 lg:flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-meta" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by name, tag or category"
                  aria-label="Search listings"
                  className="h-10 w-full rounded-full border border-border bg-surface pl-10 pr-4 text-[13.5px] text-foreground placeholder:text-meta focus:border-primary/70 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
                />
              </div>
              <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0 sm:pb-0 lg:flex-nowrap">
                <Segmented
                  value={network}
                  onChange={setNetwork}
                  options={NETWORK_FILTERS}
                  label="Network"
                />
                <Segmented
                  value={price}
                  onChange={setPrice}
                  label="Price"
                  options={[
                    ["all", "Any price"],
                    ["free", "Free"],
                    ["paid", "Paid"],
                  ]}
                />
                <Segmented
                  value={currency}
                  onChange={setCurrency}
                  label="Currency"
                  options={[
                    ["all", "Any currency"],
                    ["QIE", "QIE"],
                    ["QUSDC", "QUSDC"],
                  ]}
                />
              </div>
            </div>

            <div className="mt-6">
              {filtered.length === 0 ? (
                <EmptyState
                  icon={Store}
                  title="Nothing matches that yet"
                  body="Try clearing the filters"
                  action={
                    <Link
                      to="/launchkit/marketplace/sell"
                      className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-[13px] font-medium text-primary-foreground hover:bg-primary-hover"
                    >
                      <Sparkles className="h-3.5 w-3.5" /> List something
                    </Link>
                  }
                />
              ) : layout === "list" ? (
                <div className="space-y-2.5">
                  {shown.map((item) => (
                    <ListingRow key={item.id} item={item} />
                  ))}
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
                  {shown.map((item) => (
                    <ListingCard key={item.id} item={item} />
                  ))}
                </div>
              )}
              {more > 0 && (
                <div className="mt-8 flex flex-col items-center gap-2">
                  <button
                    onClick={() => setLimit((n) => (n < PAGE ? PAGE : n + PAGE))}
                    className="inline-flex items-center gap-2 rounded-full border border-border bg-surface-2/80 px-5 py-2.5 text-[13.5px] font-medium text-foreground transition hover:border-primary/60 hover:text-primary"
                  >
                    Show more <ChevronDown className="h-4 w-4" />
                  </button>
                  <span className="text-[12px] text-meta">
                    Showing {shown.length} of {filtered.length}
                  </span>
                </div>
              )}
            </div>
          </Section>

          <SellBand />
        </>
      )}
    </div>
  );
}

const FIRST_PAGE = 6;
const PAGE = 10;

// --- sections -------------------------------------------------------------------

function Section({
  children,
  id,
  className,
}: {
  children: ReactNode;
  id?: string;
  className?: string;
}) {
  return (
    <section
      id={id}
      className={cn("border-t border-border/70 px-4 py-14 sm:px-8 sm:py-20 lg:px-12", className)}
    >
      <div className="mx-auto max-w-6xl">{children}</div>
    </section>
  );
}

function SectionHead({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="text-center">
      <h2 className="text-[28px] font-semibold tracking-[-0.03em] text-foreground sm:text-[38px]">
        {title}
      </h2>
      <p className="mt-2 text-[14.5px] text-muted-foreground sm:text-[15.5px]">{sub}</p>
    </div>
  );
}

function Hero({
  ranked,
  latest,
  listings,
  creators,
  initialQuery,
  onSearch,
}: {
  ranked: CatalogItem[];
  latest?: CatalogItem;
  listings: number;
  creators: number;
  initialQuery: string;
  onSearch: (text: string) => void;
}) {
  const [text, setText] = useState(initialQuery);
  return (
    <section className="relative overflow-hidden px-4 pb-16 pt-14 sm:px-8 sm:pb-24 sm:pt-20 lg:px-12">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(55% 45% at 50% 28%, color-mix(in oklab, var(--color-primary) 13%, transparent), transparent 75%)",
        }}
      />
      <div className="relative mx-auto flex max-w-3xl flex-col items-center text-center">
        {latest ? (
          <Link
            to="/launchkit/marketplace/$listingId"
            params={{ listingId: latest.id }}
            className="group inline-flex max-w-full items-center gap-2 rounded-full border border-border bg-surface/80 py-1 pl-1 pr-3 text-[12.5px] text-foreground transition hover:border-primary/50"
          >
            <span className="rounded-full bg-primary px-2.5 py-0.5 text-[11.5px] font-medium text-primary-foreground">
              New
            </span>
            <span className="truncate">{latest.name} just listed</span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-meta transition group-hover:translate-x-0.5 group-hover:text-primary" />
          </Link>
        ) : (
          <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface/80 py-1 pl-1 pr-3 text-[12.5px] text-foreground">
            <span className="rounded-full bg-primary px-2.5 py-0.5 text-[11.5px] font-medium text-primary-foreground">
              95%
            </span>
            of every sale goes to its creator
          </span>
        )}

        <h1 className="mt-6 text-[38px] font-semibold leading-[1.04] tracking-[-0.04em] text-foreground sm:text-[60px]">
          Find what builders
          <br className="hidden sm:block" /> ship on QIE
        </h1>
        <p className="mt-5 max-w-xl text-[15px] leading-[1.6] text-muted-foreground sm:text-[17px]">
          Contract templates, apps, agent skills and UI kits, ready to deploy. Pay in QIE or QUSDC;
          creators keep 95% of every sale.
        </p>

        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            onSearch(text.trim());
          }}
          className="mt-8 flex w-full max-w-lg items-center gap-1.5 rounded-full border border-border bg-surface/90 p-1.5 shadow-[0_20px_50px_-30px] shadow-primary/40 focus-within:border-primary/60"
        >
          <Search className="ml-3 h-4 w-4 shrink-0 text-meta" aria-hidden />
          <input
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Search contracts, apps, skills…"
            aria-label="Search the marketplace"
            className="min-w-0 flex-1 bg-transparent px-1 text-[14.5px] text-foreground placeholder:text-meta focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          <button
            type="submit"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-primary px-4 py-2.5 text-[13.5px] font-medium text-primary-foreground transition hover:bg-primary-hover sm:px-5"
          >
            Search <ArrowRight className="hidden h-3.5 w-3.5 sm:block" />
          </button>
        </form>

        <dl className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[13px] text-muted-foreground">
          <HeroStat
            value={listings.toLocaleString("en-US")}
            label={listings === 1 ? "listing" : "listings"}
          />
          <Dot />
          <HeroStat
            value={creators.toLocaleString("en-US")}
            label={creators === 1 ? "creator" : "creators"}
          />
          <Dot />
          <HeroStat value="QIE · QUSDC" label="accepted" />
        </dl>
      </div>

      <IconCluster ranked={ranked} />
    </section>
  );
}

function HeroStat({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <dt className="sr-only">{label}</dt>
      <dd className="font-semibold tabular-nums text-foreground">{value}</dd>
      <span aria-hidden>{label}</span>
    </div>
  );
}

function Dot() {
  return <span aria-hidden className="h-1 w-1 rounded-full bg-border" />;
}

/** The template's staggered cluster of app icons, drawn from the listings
 *  people use most. Each tile opens its listing. */
function IconCluster({ ranked }: { ranked: CatalogItem[] }) {
  // One of each kind in turn, so the cluster shows the whole range.
  const tiles = useMemo(() => {
    const queues = kinds.map((k) => ranked.filter((i) => i.kind === k));
    const out: CatalogItem[] = [];
    while (out.length < 10 && queues.some((q) => q.length > 0))
      for (const q of queues) if (q.length > 0 && out.length < 10) out.push(q.shift()!);
    return out;
  }, [ranked]);
  // Before the catalog loads, one tile per kind keeps the hero's shape.
  const placeholders = tiles.length === 0 ? [...kinds, ...kinds, "template", "app"] : [];
  const columns = Array.from({ length: 5 }, (_, c) => [c * 2, c * 2 + 1]);
  return (
    <div
      aria-label="Popular listings"
      className="relative mx-auto mt-14 flex justify-center gap-2.5 sm:mt-16 sm:gap-5"
    >
      {columns.map((rows, c) => (
        <div
          key={c}
          className={cn(
            "flex flex-col gap-2.5 sm:gap-5",
            c % 2 === 1 && "translate-y-6 sm:translate-y-8",
          )}
        >
          {rows.map((i) => {
            const item = tiles[i];
            const kind = item?.kind ?? (placeholders[i] as ListingKind | undefined);
            if (!kind) return null;
            const tileClass =
              "flex h-[60px] w-[60px] items-center justify-center rounded-[16px] border border-border bg-surface/80 transition duration-200 sm:h-[92px] sm:w-[92px] sm:rounded-[22px]";
            return item ? (
              <Link
                key={i}
                to="/launchkit/marketplace/$listingId"
                params={{ listingId: item.id }}
                title={item.name}
                aria-label={item.name}
                className={cn(
                  tileClass,
                  "hover:-translate-y-1 hover:border-primary/50 hover:bg-surface-2",
                )}
              >
                <ListingIcon
                  kind={kind}
                  size="lg"
                  className="max-sm:h-9 max-sm:w-9 max-sm:rounded-[9px]"
                />
              </Link>
            ) : (
              <span key={i} className={cn(tileClass, "opacity-60")}>
                <ListingIcon
                  kind={kind}
                  size="lg"
                  className="max-sm:h-9 max-sm:w-9 max-sm:rounded-[9px]"
                />
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** "Popular right now": six cards, with the template's tabs by kind. */
function Popular({ ranked }: { ranked: CatalogItem[] }) {
  const [tab, setTab] = useState<ListingKind | "all">("all");
  const cards = ranked.filter((i) => tab === "all" || i.kind === tab).slice(0, 6);
  return (
    <Section>
      <SectionHead
        title="Popular right now"
        sub="The listings builders buy, deploy and clone the most."
      />
      <div className="-mx-4 mt-9 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:justify-center sm:px-0">
        <TabPill selected={tab === "all"} onClick={() => setTab("all")}>
          All
        </TabPill>
        {KINDS.map((k) => (
          <TabPill key={k.kind} selected={tab === k.kind} onClick={() => setTab(k.kind)}>
            {k.label}
          </TabPill>
        ))}
      </div>
      {cards.length > 0 ? (
        <div className="mt-6 grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
          {cards.map((item, i) => (
            // Four on a phone, six from tablets up.
            <div key={item.id} className={cn(i >= 4 && "max-sm:hidden")}>
              <ListingCard item={item} />
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-10 text-center text-[14px] text-muted-foreground">
          Nothing listed here yet.
        </p>
      )}
      <div className="mt-10 flex justify-center">
        <button
          onClick={scrollToListings}
          className="inline-flex items-center gap-2 rounded-full border border-border bg-surface-2/80 px-5 py-2.5 text-[13.5px] font-medium text-foreground transition hover:border-primary/60 hover:text-primary"
        >
          View all listings <ArrowDown className="h-4 w-4" />
        </button>
      </div>
    </Section>
  );
}

function CategoryCard({
  kind,
  label,
  count,
  onOpen,
}: {
  kind: ListingKind;
  label: string;
  count: number;
  onOpen: () => void;
}) {
  const style = KIND_STYLE[kind];
  const Icon = style.icon;
  return (
    <button
      onClick={onOpen}
      className="group flex flex-col items-start rounded-[14px] border border-border bg-surface p-4 text-left transition duration-200 hover:-translate-y-0.5 hover:border-primary/45 hover:bg-surface-2/50 sm:p-6"
    >
      <span
        className={cn(
          "flex h-11 w-11 items-center justify-center rounded-[11px] border",
          style.ring,
        )}
      >
        <Icon className={cn("h-5 w-5", style.tone)} />
      </span>
      <span className="mt-4 text-[15.5px] font-semibold text-foreground transition group-hover:text-primary sm:mt-5 sm:text-[16px]">
        {label}
      </span>
      <span className="mt-2 hidden text-[13.5px] leading-[1.6] text-muted-foreground sm:block">
        {KIND_DETAIL[kind]}
      </span>
      <span className="mt-1.5 inline-flex items-center gap-1.5 text-[12.5px] text-meta sm:mt-4">
        {count} {count === 1 ? "listing" : "listings"}
        <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5 group-hover:text-primary" />
      </span>
    </button>
  );
}

/** The template's closing band, here the case for selling. */
function SellBand() {
  return (
    <div className="px-4 pt-4 sm:px-8 lg:px-12">
      <div className="relative mx-auto max-w-6xl overflow-hidden rounded-[20px] border border-border bg-surface px-6 py-12 text-center sm:px-12 sm:py-16">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(60% 80% at 50% 0%, color-mix(in oklab, var(--color-primary) 16%, transparent), transparent 70%)",
          }}
        />
        <div className="relative">
          <h2 className="text-[26px] font-semibold tracking-[-0.03em] text-foreground sm:text-[34px]">
            Build it once. Get paid every time.
          </h2>
          <p className="mx-auto mt-3 max-w-lg text-[14.5px] leading-[1.6] text-muted-foreground">
            List a contract, app, skill or UI kit. Buyers pay in QIE or QUSDC, and 95% of every sale
            goes straight to your wallet.
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-2.5">
            <Link
              to="/launchkit/marketplace/sell"
              className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-[13.5px] font-medium text-primary-foreground transition hover:bg-primary-hover"
            >
              Start selling <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/launchkit/marketplace/creator"
              className="inline-flex items-center gap-2 rounded-full border border-border bg-surface-2/80 px-5 py-2.5 text-[13.5px] font-medium text-foreground transition hover:border-primary/60 hover:text-primary"
            >
              See your earnings
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

// --- controls -------------------------------------------------------------------

function TabPill({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        "shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-[13.5px] transition",
        selected
          ? "bg-primary font-medium text-primary-foreground"
          : "border border-border bg-surface text-muted-foreground hover:border-primary/40 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  icons,
}: {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<readonly [T, ReactNode]>;
  /** Names the group for screen readers. */
  label: string;
  /** The options are icons: each gets a title. */
  icons?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex h-10 shrink-0 items-center rounded-full border border-border bg-surface p-1"
    >
      {options.map(([key, text]) => (
        <button
          key={key}
          onClick={() => onChange(key)}
          aria-pressed={value === key}
          title={icons ? `${key[0].toUpperCase()}${key.slice(1)} view` : undefined}
          className={cn(
            "flex h-full items-center rounded-full px-3 text-[12.5px] transition",
            value === key
              ? "bg-surface-2 text-foreground shadow-[inset_0_0_0_1px] shadow-border"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
