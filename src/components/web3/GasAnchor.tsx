import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import type { GasLink } from "@/lib/chains";

/** The "get gas" link: DevStation's own QIE App (the QIEDEX swap) opens in
 *  the console; an outside page (a faucet) opens in a new tab. */
export function GasAnchor({
  gas,
  className,
  title,
  children,
}: {
  gas: GasLink;
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  if (gas.plugin) {
    return (
      <Link to="/launchkit/plugins" search={{ p: gas.plugin }} title={title} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <a href={gas.url} target="_blank" rel="noreferrer" title={title} className={className}>
      {children}
    </a>
  );
}
