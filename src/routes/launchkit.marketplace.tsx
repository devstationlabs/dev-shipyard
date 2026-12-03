import { createFileRoute, Outlet } from "@tanstack/react-router";

// The marketplace: one place to find, buy and sell what builders make on
// DevStation. Contract templates, whole apps, agent skills and UI kits, priced
// in QIE or QUSDC. The Templates page folded into it: built-in templates are
// listed here as official, free listings.
//
// This file is the layout. Browse, a listing, Sell, Earnings and Library are
// its children.

export const Route = createFileRoute("/launchkit/marketplace")({
  component: Marketplace,
});

function Marketplace() {
  return <Outlet />;
}
