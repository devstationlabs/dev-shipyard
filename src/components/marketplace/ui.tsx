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
  Store,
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

// The marketplace's building blocks. The browse page's layout follows the
// ToolStack directory template (framer.com/marketplace), drawn in the app's
// own tokens (amber primary, surface and border) so the store still reads as
// part of DevStation.

export const KIND_STYLE: Record<
  ListingKind,
  {
    icon: ComponentType<{ className?: string }>;
    tone: string;
    ring: string;
    glow: string;
    /** The solid icon tile's gradient. */
    tile: string;
  }
> = {
  template: {
    icon: FileCode2,
    tone: "text-primary",
    ring: "border-primary/40 bg-primary/10",
    glow: "from-primary/15",
    tile: "from-primary to-primary-hover",
  },
  app: {
    icon: AppWindow,
    tone: "text-info",
    ring: "border-info/40 bg-info/10",
    glow: "from-info/15",
    tile: "from-sky-500 to-blue-600",
  },
  skill: {
    icon: Wand2,
    tone: "text-success",
    ring: "border-success/40 bg-success/10",
    glow: "from-success/15",
    tile: "from-emerald-500 to-green-600",
  },
  "ui-kit": {
    icon: LayoutTemplate,
    tone: "text-violet-400",
    ring: "border-violet-400/40 bg-violet-400/10",
    glow: "from-violet-400/15",
    tile: "from-violet-500 to-indigo-600",
  },
};

export function KindBadge({ kind, className }: { kind: ListingKind; className?: string }) {
  const style = KIND_STYLE[kind];
  const Icon = style.icon;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10.5px] uppercase tracking-wider",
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
        "inline-flex items-center gap-1 rounded border border-border bg-surface-2/60 px-1.5 py-0.5 font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground",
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
        <span className="text-[10.5px] font-normal opacity-80">/ deploy</span>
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

// --- listings, after the ToolStack directory template ---------------------------
//
// A listing reads like an entry in a well-kept directory: a coloured icon
// tile, the name with one line under it (what it is, who made it), a short
// description, then a footer with its category and price. Cards in a grid,
// rows in a list; both open the listing's page, where buying happens.

/** Listed this recently, a listing carries a "New" pill. */
const NEW_FOR_MS = 14 * 24 * 60 * 60 * 1000;

function isNewListing(item: Pick<CatalogItem, "createdAt">, now = Date.now()): boolean {
  return item.createdAt > 0 && now - item.createdAt < NEW_FOR_MS;
}

/** The listing's icon on a solid tile in its kind's colour. */
export function ListingIcon({
  kind,
  size = "md",
  className,
}: {
  kind: ListingKind;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const style = KIND_STYLE[kind];
  const Icon = style.icon;
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center bg-gradient-to-br text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.25)]",
        style.tile,
        size === "sm" && "h-9 w-9 rounded-[9px]",
        size === "md" && "h-11 w-11 rounded-[11px]",
        size === "lg" && "h-12 w-12 rounded-[12px]",
        className,
      )}
    >
      <Icon className={size === "sm" ? "h-[18px] w-[18px]" : "h-[22px] w-[22px]"} />
    </span>
  );
}

/** A small rounded label: a category, a network. */
export function Pill({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-surface-2/70 px-2.5 py-[3px] text-[11.5px] text-muted-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Mainnet or Testnet as a dot in a pill; a built-in deploys to either. */
function NetworkPill({ chainId }: { chainId: number | null }) {
  const name = networkShortName(chainId);
  return (
    <Pill>
      {name ? (
        <span
          aria-hidden
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            chainId === qieMainnet.id ? "bg-success" : "bg-warning",
          )}
        />
      ) : (
        <Globe className="h-3 w-3" aria-hidden />
      )}
      {name ?? "Any network"}
    </Pill>
  );
}

/** The price as coloured text: free in green, paid in the accent. */
export function PriceText({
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
        "whitespace-nowrap text-[14px] font-medium tabular-nums",
        free ? "text-success" : "text-primary",
        className,
      )}
    >
      {formatPrice(item.price, item.currency)}
      {!free && item.model === "per-deploy" && (
        <span className="ml-1 text-[12px] font-normal opacity-75">/ deploy</span>
      )}
    </span>
  );
}

/** "Contract template · by DevStation", the line under a listing's name. */
function Byline({ item }: { item: CatalogItem }) {
  return (
    <span className="flex min-w-0 items-center gap-1 text-[12.5px] text-muted-foreground">
      <span className="shrink-0">{kindInfo(item.kind).singular}</span>
      {(item.official || item.creator) && <span aria-hidden>·</span>}
      {item.official ? (
        <span className="inline-flex min-w-0 items-center gap-1 text-success">
          <BadgeCheck className="h-3 w-3 shrink-0" aria-hidden />
          <span className="truncate">DevStation</span>
        </span>
      ) : item.creator ? (
        <span className="min-w-0 truncate">
          <BuilderName address={item.creator} link={false} />
        </span>
      ) : null}
    </span>
  );
}

/** Sales, deploys and clones, each left out while it is zero. */
function Counts({ item, className }: { item: CatalogItem; className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5 text-[12px] text-meta", className)}>
      {item.price > 0n && <Stat icon={ShoppingBag} value={item.sales} label="sold" />}
      {item.kind === "template" && <Stat icon={Rocket} value={item.deploys} label="deploys" />}
      {item.source === "market" && <Stat icon={Heart} value={item.tips} label="tips" />}
      <Stat icon={Copy} value={item.clones + item.downloads} label="clones and downloads" />
    </span>
  );
}

function FeaturedMark() {
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/15 px-2 py-[3px] text-[11px] font-medium text-primary"
      title="Featured"
    >
      <Star className="h-3 w-3 fill-current" aria-hidden /> Featured
    </span>
  );
}

function NewMark() {
  return (
    <span className="inline-flex shrink-0 items-center rounded-full border border-primary/40 bg-primary/10 px-2 py-[2px] text-[11px] text-primary">
      New
    </span>
  );
}

/** A listing as a card: the grid layout, and the "Popular" section. */
export function ListingCard({ item }: { item: CatalogItem }) {
  const description = useDescription(item);
  return (
    <Link
      to="/launchkit/marketplace/$listingId"
      params={{ listingId: item.id }}
      className={cn(
        "group flex h-full flex-col rounded-[14px] border bg-surface p-5 transition duration-200",
        "hover:-translate-y-0.5 hover:border-primary/45 hover:bg-surface-2/50 hover:shadow-[0_18px_40px_-24px] hover:shadow-primary/40",
        item.featured ? "border-primary/35" : "border-border",
      )}
    >
      <div className="flex items-start gap-3">
        <ListingIcon kind={item.kind} />
        <div className="min-w-0 flex-1 pt-0.5">
          <h3 className="truncate text-[15.5px] font-semibold leading-tight text-foreground transition group-hover:text-primary">
            {item.name}
          </h3>
          <div className="mt-1">
            <Byline item={item} />
          </div>
        </div>
        {item.featured ? <FeaturedMark /> : isNewListing(item) ? <NewMark /> : null}
      </div>

      <p
        className="mb-4 mt-4 line-clamp-2 min-h-[2.75rem] text-[13.5px] leading-[1.6] text-muted-foreground"
        title={description}
      >
        {description}
      </p>

      <div className="mt-auto flex items-center justify-between gap-3 border-t border-border pt-4">
        <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
          <Pill className="truncate">{item.category || kindInfo(item.kind).label}</Pill>
          {item.source !== "builtin" && <NetworkPill chainId={item.chainId} />}
        </div>
        <PriceText item={item} />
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
    <span className="inline-flex items-center gap-1 tabular-nums" title={`${value} ${label}`}>
      <Icon className="h-3 w-3" /> {value.toLocaleString("en-US")}
    </span>
  );
}

/** One listing as a row: the list layout, "Recently listed" and the library.
 *  On wide screens it runs across: icon and name, a "New" pill, the
 *  description, category, network and price. On a phone it stacks. */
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
  const description = useDescription(item);
  const paid = item.price > 0n;
  return (
    <Link
      to="/launchkit/marketplace/$listingId"
      params={{ listingId: item.id }}
      className={cn(
        "group flex flex-col gap-3 rounded-[14px] border bg-surface px-4 py-4 transition duration-200 sm:px-5 lg:flex-row lg:items-center lg:gap-5",
        "hover:border-primary/45 hover:bg-surface-2/50",
        item.featured ? "border-primary/35" : "border-border",
      )}
    >
      <div className="flex min-w-0 items-center gap-3 lg:w-72 lg:shrink-0">
        <ListingIcon kind={item.kind} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[15px] font-semibold leading-tight text-foreground transition group-hover:text-primary">
            {item.name}
          </h3>
          <div className="mt-1">
            <Byline item={item} />
          </div>
        </div>
        {/* The price sits beside the name until the row is wide enough. */}
        <PriceText item={item} className="lg:hidden" />
      </div>

      <div className="flex min-w-0 flex-1 items-start gap-3 lg:items-center">
        <div className="flex shrink-0 items-center gap-1.5 empty:hidden">
          {badge && <Pill>{badge}</Pill>}
          {item.featured ? <FeaturedMark /> : isNewListing(item) ? <NewMark /> : null}
        </div>
        <p
          className="line-clamp-2 min-w-0 text-[13.5px] leading-[1.55] text-muted-foreground lg:line-clamp-1"
          title={description}
        >
          {description}
        </p>
      </div>

      <div className="flex items-center justify-between gap-3 lg:shrink-0 lg:justify-end lg:gap-4">
        <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
          <Pill className="hidden truncate sm:inline-flex">
            {item.category || kindInfo(item.kind).label}
          </Pill>
          <NetworkPill chainId={item.chainId} />
          <Counts item={item} className="ml-1 xl:ml-2" />
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <PriceText item={item} className="hidden lg:inline" />
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[12.5px] font-medium transition",
              paid && !action
                ? "bg-primary text-primary-foreground group-hover:bg-primary-hover"
                : "border border-border text-foreground group-hover:border-primary/60 group-hover:text-primary",
            )}
          >
            {action ?? (paid ? "Buy" : "View")}
            <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
          </span>
        </div>
      </div>
    </Link>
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
      <div className="font-mono text-[10.5px] uppercase tracking-wider text-meta">{label}</div>
      <div className="mt-1 font-mono text-xl font-bold text-foreground">{value}</div>
      {hint && <div className="mt-0.5 font-mono text-[10.5px] text-meta">{hint}</div>}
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

/** The marketplace's own bar, across its pages: where you are, its four
 *  pages, and the way in for sellers. */
export function MarketNav({ active }: { active: "browse" | "sell" | "creator" | "library" }) {
  const tabs = [
    { key: "browse", label: "Browse", to: "/launchkit/marketplace" },
    { key: "sell", label: "Sell", to: "/launchkit/marketplace/sell" },
    { key: "creator", label: "Earnings", to: "/launchkit/marketplace/creator" },
    { key: "library", label: "Library", to: "/launchkit/marketplace/library" },
  ] as const;
  return (
    <div className="px-4 pt-4 sm:px-8 sm:pt-5 lg:px-12">
      <div className="flex items-center gap-2 rounded-[14px] border border-border bg-surface/70 p-1.5 pl-2 backdrop-blur sm:gap-4 sm:pl-3">
        <Link
          to="/launchkit/marketplace"
          className="flex shrink-0 items-center gap-2 rounded-md text-[14.5px] font-semibold text-foreground"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-[9px] bg-gradient-to-br from-primary to-primary-hover text-primary-foreground">
            <Store className="h-4 w-4" aria-hidden />
          </span>
          <span className="hidden sm:inline">Marketplace</span>
        </Link>
        <nav
          aria-label="Marketplace"
          className="flex min-w-0 flex-1 justify-start gap-0.5 overflow-x-auto sm:justify-center"
        >
          {tabs.map((tab) => (
            <Link
              key={tab.key}
              to={tab.to}
              aria-current={active === tab.key ? "page" : undefined}
              className={cn(
                "shrink-0 rounded-full px-3 py-1.5 text-[13.5px] transition",
                active === tab.key
                  ? "bg-surface-2 text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {tab.label}
            </Link>
          ))}
        </nav>
        {active !== "sell" && (
          <Link
            to="/launchkit/marketplace/sell"
            className="hidden shrink-0 items-center gap-1.5 rounded-full border border-border bg-surface-2/80 px-4 py-2 text-[13px] font-medium text-foreground transition hover:border-primary/60 hover:text-primary md:inline-flex"
          >
            Start selling <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>
    </div>
  );
}
