import { useMemo } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, Library, RefreshCw, Wallet } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { useLibrary } from "@/hooks/useMarketplace";
import { marketItem } from "@/components/marketplace/catalog";
import { isListed } from "@/lib/marketplace/library";
import { networkFullName } from "@/lib/marketplace/networks";
import {
  EmptyState,
  ListingListHeader,
  ListingRow,
  MarketNav,
  RowSkeleton,
} from "@/components/marketplace/ui";

export const Route = createFileRoute("/launchkit/marketplace/library")({
  head: () => ({ meta: [{ title: "Your library: DevStation Marketplace" }] }),
  component: LibraryPage,
});

// What the wallet bought on every network, in one list, read from its
// purchase record (purchasesOf, then each listing) rather than from the
// catalog: a listing its creator deactivated or that was hidden still
// belongs to whoever paid for it, and its files still download. Each
// purchase carries its network (m-<n> on Mainnet, m-<chain>-<n> elsewhere),
// so buying listing 3 on Testnet never shows the Mainnet listing 3 as owned.
function LibraryPage() {
  const library = useLibrary();
  const owned = useMemo(
    () => library.listings.map((l) => ({ item: marketItem(l), listed: isListed(l) })),
    [library.listings],
  );

  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "Marketplace", "Library"]}
        title="Your library"
        subtitle="What this wallet has bought"
      />
      <MarketNav active="library" />
      <div className="space-y-4 px-5 py-6 sm:px-8 lg:px-12">
        {library.address && library.failed.length > 0 && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning"
          >
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5" />
              Could not read your purchases on{" "}
              {library.failed.map((id) => networkFullName(id)).join(" and ")}: the list below may be
              missing some.
            </span>
            <button
              onClick={() => void library.refetch()}
              className="inline-flex items-center gap-1 font-mono text-[10.5px] font-bold hover:underline"
            >
              <RefreshCw className="h-3 w-3" /> Retry
            </button>
          </div>
        )}
        {!library.address ? (
          <EmptyState icon={Wallet} title="Connect a wallet" />
        ) : library.loading && owned.length === 0 ? (
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
            {Array.from({ length: 3 }, (_, i) => (
              <RowSkeleton key={i} />
            ))}
          </div>
        ) : owned.length === 0 && library.failed.length === 0 ? (
          <EmptyState
            icon={Library}
            title="Nothing here yet"
            body="Purchases stay here for good"
            action={
              <Link
                to="/launchkit/marketplace"
                className="rounded bg-primary px-3 py-1.5 font-mono text-xs font-bold text-primary-foreground hover:bg-primary-hover"
              >
                Browse
              </Link>
            }
          />
        ) : owned.length > 0 ? (
          <div className="overflow-hidden rounded-lg border border-border bg-surface">
            <ListingListHeader />
            <div className="divide-y divide-border">
              {owned.map(({ item, listed }) => (
                <ListingRow
                  key={item.id}
                  item={item}
                  action="Open"
                  badge={listed ? undefined : "No longer listed"}
                />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
