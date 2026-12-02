import { useMemo } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Library, Wallet } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { useAllMarketPurchases } from "@/hooks/useMarketplace";
import { useCatalog } from "@/components/marketplace/catalog";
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

// What the wallet bought on every network, in one list. Each purchase is
// matched by its catalog id, which names the network (m-<n> on Mainnet,
// m-<chain>-<n> elsewhere), so buying listing 3 on Testnet never shows the
// Mainnet listing 3 as owned.
function LibraryPage() {
  const purchases = useAllMarketPurchases();
  const { items, loading } = useCatalog();

  const owned = useMemo(
    () => items.filter((item) => purchases.ids.has(item.id)),
    [items, purchases.ids],
  );

  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "Marketplace", "Library"]}
        title="Your library"
        subtitle="What this wallet has bought"
      />
      <MarketNav active="library" />
      <div className="px-5 py-6 sm:px-8 lg:px-12">
        {!purchases.address ? (
          <EmptyState icon={Wallet} title="Connect a wallet" />
        ) : (loading || purchases.loading) && owned.length === 0 ? (
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
            {Array.from({ length: 3 }, (_, i) => (
              <RowSkeleton key={i} />
            ))}
          </div>
        ) : owned.length === 0 ? (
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
        ) : (
          <div className="overflow-hidden rounded-lg border border-border bg-surface">
            <ListingListHeader />
            <div className="divide-y divide-border">
              {owned.map((item) => (
                <ListingRow key={item.id} item={item} action="Open" />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
