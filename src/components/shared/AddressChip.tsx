import { Copy, ExternalLink, Check } from "lucide-react";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { truncateAddress } from "@/lib/wallet";
import { useActiveChain } from "@/hooks/useActiveChain";
import { slugForChainId } from "@/lib/explorer/network";
import { useLabelLookup } from "@/hooks/useContractLabels";
import { useQieName } from "@/hooks/useQieIdentity";
import { cn } from "@/lib/utils";

interface Props {
  address: string;
  showLabel?: boolean;
  full?: boolean;
  className?: string;
}

export function AddressChip({ address, showLabel = true, full = false, className }: Props) {
  const [copied, setCopied] = useState(false);
  const { chainId } = useActiveChain();
  const network = slugForChainId(chainId);
  // Real on-chain names from ContractLabelRegistry. useAllLabels underneath is
  // a shared React Query key with a 15s staleTime, so the many AddressChips on
  // a Routebook call tree all read one cached fetch rather than one each.
  const { name: onChainName, approved, settled } = useLabelLookup(showLabel ? address : undefined);
  // A contract's registry label first; otherwise the wallet's .qie name.
  // Asked only once the registry has answered: a labelled contract needs no
  // name lookup, and every lookup spends the visitor's allowance.
  const qie = useQieName(showLabel && settled && !onChainName && !full ? address : undefined);
  // A .qie name is shown in the ordinary text colour, not the colour of a
  // verified registry label: it says who holds the wallet, not what a
  // contract is.
  // A community label (not approved by the registry) is anyone's claim: it is
  // shown in the ordinary colour and tagged, never styled as a verified name.
  const label = onChainName
    ? { name: onChainName, verified: approved, community: !approved }
    : qie
      ? { name: qie.full, verified: false, community: false }
      : undefined;

  const copy = () => {
    navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <span className={cn("inline-flex items-center gap-1.5 font-mono text-xs", className)}>
      {label ? (
        <span
          className={label.verified ? "text-info" : "text-foreground"}
          title={label.community ? `${address} · community label, unverified` : address}
        >
          {label.name}
          {label.community && (
            <span className="ml-1 rounded border border-border px-1 text-[9.5px] text-meta">
              community
            </span>
          )}
        </span>
      ) : (
        <span className="text-foreground">{full ? address : truncateAddress(address)}</span>
      )}
      <button
        onClick={copy}
        className="text-meta transition hover:text-muted-foreground"
        aria-label="Copy address"
      >
        {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
      </button>
      <Link
        to="/explorer/$network/address/$hash"
        params={{ network, hash: address }}
        className="text-meta transition hover:text-muted-foreground"
        aria-label="View on DevStation explorer"
      >
        <ExternalLink className="h-3 w-3" />
      </Link>
    </span>
  );
}
