import type { ComponentType, ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import {
  AppWindow,
  ArrowRight,
  BadgeCheck,
  Copy,
  FileCode2,
  Globe,
  Heart,
  LayoutTemplate,
  Rocket,
  ShoppingBag,
  Star,
  Wand2,
} from "lucide-react";
import { cn } from "@/lib/utils";

import {
  DEFAULT_MARKET_CHAIN_ID,
  formatPrice,
  kindInfo,
  type ListingKind,
} from "@/lib/marketplace/listing";
import { networkFullName, networkShortName } from "@/lib/marketplace/networks";
import { qieMainnet } from "@/lib/chains";
import { useMarketDescription } from "@/hooks/useMarketplace";
import type { CatalogItem } from "./catalog";
import { BuilderName } from "@/components/builder/BuilderName";

// The marketplace's building blocks. Kept to the app's own tokens (amber
// primary, mono type, surface and border) so the store reads as part of
// DevStation rather than a page borrowed from somewhere else.

export const KIND_STYLE: Record<
  ListingKind,
  { icon: ComponentType<{ className?: string }>; tone: string; ring: string; glow: string }
> = {
  template: {
    icon: FileCode2,
    tone: "text-primary",
    ring: "border-primary/40 bg-primary/10",
    glow: "from-primary/15",
  },
  app: {
    icon: AppWindow,
    tone: "text-info",
    ring: "border-info/40 bg-info/10",
    glow: "from-info/15",
  },
  skill: {
    icon: Wand2,
    tone: "text-success",
    ring: "border-success/40 bg-success/10",
    glow: "from-success/15",
  },
  "ui-kit": {
    icon: LayoutTemplate,
    tone: "text-warning",
    ring: "border-warning/40 bg-warning/10",
    glow: "from-warning/15",
  },
};

export function KindBadge({ kind, className }: { kind: ListingKind; className?: string }) {
  const style = KIND_STYLE[kind];
  const Icon = style.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider",
        style.ring,
        style.tone,
        className,
      )}
    >
      <Icon className="h-3 w-3" />
      {kindInfo(kind).singular}
    </span>
  );
}

/** The network a listing is sold on. Mainnet and Testnet listings sit side by
 *  side in the catalog, so every one says which it is. A built-in (no
 *  network) is free and deploys anywhere, and says that instead. */
export function NetworkBadge({
  chainId,
  className,
}: {
  chainId: number | null;
  className?: string;
}) {
  const name = networkShortName(chainId);
  const mainnet = chainId === qieMainnet.id;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded border border-border bg-surface-2/60 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground",
        className,
      )}
      title={
        chainId === null
          ? "Ships with DevStation: deploy it to Mainnet or Testnet"
          : `Sold on ${networkFullName(chainId)}`
      }
    >
      {name ? (
        <span
          aria-hidden
          className={cn("h-1.5 w-1.5 rounded-full", mainnet ? "bg-success" : "bg-warning")}
        />
      ) : (
        <Globe className="h-3 w-3" />
      )}
      {name ?? "Any network"}
    </span>
  );
}

export function PriceTag({
  item,
  className,
}: {
  item: Pick<CatalogItem, "price" | "currency" | "model">;
  className?: string;
}) {
  const free = item.price === 0n;
  return (
    <span
      className={cn(
        "inline-flex items-baseline gap-1 rounded px-2 py-0.5 font-mono text-xs font-bold",
        free ? "bg-success/10 text-success" : "bg-primary/10 text-primary",
        className,
      )}
    >
      {formatPrice(item.price, item.currency)}
      {!free && item.model === "per-deploy" && (
        <span className="text-[10px] font-normal opacity-80">/ deploy</span>
      )}
    </span>
  );
}

/** A market listing's description, read on demand from the listing's own
 *  network: the summary page leaves the long strings out, so a card or row
 *  fetches its own when it renders. */
function useDescription(item: CatalogItem): string {
  const { data } = useMarketDescription(
    item.chainId ?? DEFAULT_MARKET_CHAIN_ID,
    Number(item.key),
    item.source === "market" && !item.description,
  );
  return item.description || data || kindInfo(item.kind).blurb;
}

export function ListingCard({ item }: { item: CatalogItem }) {
  const style = KIND_STYLE[item.kind];
  const description = useDescription(item);
  return (
    <Link
      to="/launchkit/marketplace/$listingId"
      params={{ listingId: item.id }}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-lg border bg-surface p-3 transition",
        "hover:-translate-y-0.5 hover:border-primary/50 hover:shadow-[0_8px_30px_-12px] hover:shadow-primary/30",
        item.featured ? "border-primary/40" : "border-border",
      )}
    >
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b to-transparent opacity-0 transition group-hover:opacity-100",
          style.glow,
        )}
      />
      <div className="relative flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          <KindBadge kind={item.kind} />
          {item.source !== "builtin" && <NetworkBadge chainId={item.chainId} />}
        </div>
        <div className="flex items-center gap-1.5">
          {item.featured && (
            <span className="inline-flex items-center gap-1 rounded bg-primary px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-primary-foreground">
              <Star className="h-3 w-3" /> Featured
            </span>
          )}
          {item.official && (
            <span
              className="inline-flex items-center gap-1 font-mono text-[10px] uppercase text-success"
              title="Ships with DevStation. Not a third-party audit."
            >
              <BadgeCheck className="h-3 w-3" /> Official
            </span>
          )}
        </div>
      </div>

      <h3 className="relative mt-2 line-clamp-1 font-mono text-sm font-bold text-foreground">
        {item.name}
      </h3>
      <p
        className="relative mt-1 line-clamp-1 text-[10.5px] text-muted-foreground"
        title={description}
      >
        {description}
      </p>

      {item.tags.length > 0 && (
        <div className="relative mt-2 flex flex-wrap gap-1">
          {item.tags.slice(0, 3).map((tag) => (
            <span
              key={tag}
              className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
            >
              {tag}
            </span>
          ))}
        </div>
      )}

      <div className="relative mt-auto flex items-center justify-between gap-2 border-t border-border pt-2 font-mono text-[10px] text-meta">
        <span className="truncate">
          {item.official ? (
            "by DevStation"
          ) : item.creator ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              by <BuilderName address={item.creator} link={false} />
            </span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {item.price > 0n && <Stat icon={ShoppingBag} value={item.sales} label="sold" />}
          {item.kind === "template" && <Stat icon={Rocket} value={item.deploys} label="deploys" />}
          {item.source === "market" && <Stat icon={Heart} value={item.tips} label="tips" />}
          <Stat icon={Copy} value={item.clones + item.downloads} label="clones and downloads" />
          <PriceTag item={item} />
        </span>
      </div>
    </Link>
  );
}

function Stat({
  icon: Icon,
  value,
  label,
}: {
  icon: ComponentType<{ className?: string }>;
  value: number;
  label: string;
}) {
  // Nothing yet is shown as nothing, not as a 0.
  if (!value) return null;
  return (
    <span className="inline-flex items-center gap-0.5" title={`${value} ${label}`}>
      <Icon className="h-3 w-3" /> {value}
    </span>
  );
}

// --- list layout --------------------------------------------------------------
//
// The browse page's default: one row per listing, in a single bordered list,
// with fixed columns on wide screens (creator, sales, deploys, price) so a
// long list scans like a table. On a phone each row stacks: icon, name and
// badges on top, then creator, price and the action on one line below.

/** Column headings over the list, on screens wide enough for the columns. */
export function ListingListHeader() {
  return (
    <div className="hidden items-center gap-4 border-b border-border bg-surface-2/40 px-4 py-2 font-mono text-[10px] uppercase tracking-wider text-meta lg:flex">
      <span className="min-w-0 flex-1">Listing</span>
      <span className="w-40 shrink-0">Creator</span>
      <span className="w-14 shrink-0 text-right">Sales</span>
      <span className="w-16 shrink-0 text-right">Deploys</span>
      <span className="w-44 shrink-0 text-right">Price</span>
    </div>
  );
}

function CreatorText({ item, className }: { item: CatalogItem; className?: string }) {
  if (item.official) {
    return (
      <span className={cn("inline-flex min-w-0 items-center gap-1 text-success", className)}>
        <BadgeCheck className="h-3 w-3 shrink-0" />
        <span className="truncate">DevStation</span>
      </span>
    );
  }
  if (!item.creator) return <span className={cn("text-meta", className)}>–</span>;
  return (
    <span className={cn("inline-flex min-w-0 items-center", className)}>
      <BuilderName address={item.creator} link={false} avatar />
    </span>
  );
}

/** One listing as a row. The whole row opens the listing; buying happens on
 *  its page, which checks access and pays on the listing's own network. */
export function ListingRow({
  item,
  action,
  badge,
}: {
  item: CatalogItem;
  /** The action's label; "Buy" for a paid listing and "View" otherwise. The
   *  library passes "Open": what is there is already paid for. */
  action?: string;
  /** A note beside the name, e.g. "No longer listed" in the library. */
  badge?: string;
}) {
  const style = KIND_STYLE[item.kind];
  const Icon = style.icon;
  const description = useDescription(item);
  const paid = item.price > 0n;
  // A count that cannot apply (sales of something free, deploys of a skill
  // that has never had one) is a dash, not a zero.
  const sales = paid ? item.sales : null;
  const deploys = item.kind === "template" || item.deploys > 0 ? item.deploys : null;
  return (
    <Link
      to="/launchkit/marketplace/$listingId"
      params={{ listingId: item.id }}
      className={cn(
        "group relative flex flex-col gap-3 px-3 py-3 transition hover:bg-surface-2/60 sm:px-4 lg:flex-row lg:items-center lg:gap-4",
        item.featured && "bg-primary/[0.03]",
      )}
    >
      {item.featured && <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-primary" />}
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span
          className={cn(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-md border",
            style.ring,
          )}
        >
          <Icon className={cn("h-5 w-5", style.tone)} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="truncate font-mono text-sm font-bold text-foreground group-hover:text-primary">
              {item.name}
            </h3>
            {badge && (
              <span className="shrink-0 rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[9.5px] uppercase text-muted-foreground">
                {badge}
              </span>
            )}
            {item.featured && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded bg-primary px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase text-primary-foreground">
                <Star className="h-2.5 w-2.5" /> Featured
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground" title={description}>
            {description}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <KindBadge kind={item.kind} />
            <NetworkBadge chainId={item.chainId} />
            {/* Columns take these over on wide screens. */}
            <span className="flex items-center gap-2 font-mono text-[10px] text-meta lg:hidden">
              {sales !== null && <Stat icon={ShoppingBag} value={sales} label="sold" />}
              {deploys !== null && <Stat icon={Rocket} value={deploys} label="deploys" />}
            </span>
          </div>
        </div>
      </div>

      <div className="hidden w-40 shrink-0 font-mono text-[11px] text-muted-foreground lg:block">
        <CreatorText item={item} />
      </div>
      <RowCount value={sales} label="sold" className="w-14" />
      <RowCount value={deploys} label="deploys" className="w-16" />

      <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-2.5 lg:w-44 lg:shrink-0 lg:justify-end lg:border-0 lg:pt-0">
        <CreatorText
          item={item}
          className="min-w-0 font-mono text-[10.5px] text-muted-foreground lg:hidden"
        />
        <div className="flex shrink-0 items-center gap-2">
          <PriceTag item={item} />
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded px-2.5 py-1 font-mono text-[10.5px] font-bold transition",
              paid && !action
                ? "bg-primary text-primary-foreground group-hover:bg-primary-hover"
                : "border border-border text-foreground group-hover:border-primary group-hover:text-primary",
            )}
          >
            {action ?? (paid ? "Buy" : "View")}
            <ArrowRight className="h-3 w-3" />
          </span>
        </div>
      </div>
    </Link>
  );
}

function RowCount({
  value,
  label,
  className,
}: {
  value: number | null;
  label: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "hidden shrink-0 text-right font-mono text-xs tabular-nums lg:block",
        value ? "text-foreground" : "text-meta",
        className,
      )}
      title={value === null ? undefined : `${value} ${label}`}
    >
      {value === null ? "–" : value.toLocaleString("en-US")}
    </span>
  );
}

export function RowSkeleton() {
  return (
    <div className="flex animate-pulse items-center gap-3 px-3 py-3 sm:px-4">
      <div className="h-10 w-10 shrink-0 rounded-md bg-surface-2" />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="h-3.5 w-1/3 rounded bg-surface-2" />
        <div className="h-3 w-2/3 rounded bg-surface-2" />
      </div>
      <div className="hidden h-5 w-24 rounded bg-surface-2 sm:block" />
    </div>
  );
}

/** A featured listing, small enough to sit in a strip above the list. */
export function FeaturedChip({ item }: { item: CatalogItem }) {
  const style = KIND_STYLE[item.kind];
  const Icon = style.icon;
  return (
    <Link
      to="/launchkit/marketplace/$listingId"
      params={{ listingId: item.id }}
      className="group flex w-64 shrink-0 items-center gap-3 rounded-lg border border-primary/40 bg-surface p-2.5 transition hover:border-primary hover:bg-surface-2/60"
    >
      <span
        className={cn(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-md border",
          style.ring,
        )}
      >
        <Icon className={cn("h-4 w-4", style.tone)} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-mono text-xs font-bold text-foreground group-hover:text-primary">
          {item.name}
        </span>
        <span className="mt-1 flex items-center gap-1.5">
          <PriceTag item={item} className="px-1.5 text-[10.5px]" />
          <NetworkBadge chainId={item.chainId} />
        </span>
      </span>
    </Link>
  );
}

export function CardSkeleton() {
  return (
    <div className="flex h-36 animate-pulse flex-col rounded-lg border border-border bg-surface p-3">
      <div className="h-4 w-24 rounded bg-surface-2" />
      <div className="mt-4 h-5 w-2/3 rounded bg-surface-2" />
      <div className="mt-3 h-3 w-full rounded bg-surface-2" />
      <div className="mt-auto h-4 w-full rounded bg-surface-2" />
    </div>
  );
}

export function StatTile({
  label,
  value,
  hint,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-surface/70 px-4 py-3 backdrop-blur">
      <div className="font-mono text-[10px] uppercase tracking-wider text-meta">{label}</div>
      <div className="mt-1 font-mono text-xl font-bold text-foreground">{value}</div>
      {hint && <div className="mt-0.5 font-mono text-[10px] text-meta">{hint}</div>}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-dashed border-border bg-surface/50 px-6 py-14 text-center">
      <Icon className="mx-auto h-7 w-7 text-meta" />
      <p className="mt-3 font-mono text-sm text-foreground">{title}</p>
      {body && <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">{body}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

/** Tabs across the marketplace's own pages. */
export function MarketNav({ active }: { active: "browse" | "sell" | "creator" | "library" }) {
  const tabs = [
    { key: "browse", label: "Browse", to: "/launchkit/marketplace" },
    { key: "sell", label: "Sell", to: "/launchkit/marketplace/sell" },
    { key: "creator", label: "Earnings", to: "/launchkit/marketplace/creator" },
    { key: "library", label: "Library", to: "/launchkit/marketplace/library" },
  ] as const;
  return (
    <nav className="flex gap-1 overflow-x-auto border-b border-border px-5 sm:px-8 lg:px-12">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          to={tab.to}
          className={cn(
            "-mb-px shrink-0 border-b-2 px-3 py-2.5 font-mono text-xs transition",
            active === tab.key
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
