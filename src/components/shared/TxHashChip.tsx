import { Copy, ExternalLink, Check } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { truncateHash } from "@/lib/wallet";
import { useActiveChain } from "@/hooks/useActiveChain";
import { slugForChainId } from "@/lib/explorer/network";
import { cn } from "@/lib/utils";
import { useCopy } from "@/hooks/useCopy";

export function TxHashChip({ hash, className }: { hash: string; className?: string }) {
  const { copied, copy } = useCopy();
  const { chainId } = useActiveChain();
  const network = slugForChainId(chainId);

  return (
    <span className={cn("inline-flex items-center gap-1.5 font-mono text-xs text-code", className)}>
      <span>{truncateHash(hash)}</span>
      <button
        onClick={() => void copy(hash)}
        aria-label={copied ? "Transaction hash copied" : "Copy transaction hash"}
        className="text-meta transition hover:text-muted-foreground"
      >
        {copied ? (
          <Check className="h-3 w-3 text-success" aria-hidden />
        ) : (
          <Copy className="h-3 w-3" aria-hidden />
        )}
      </button>
      <Link
        to="/explorer/$network/tx/$hash"
        params={{ network, hash }}
        className="text-meta transition hover:text-muted-foreground"
        title="View on DevStation explorer"
        aria-label="View on DevStation explorer"
      >
        <ExternalLink className="h-3 w-3" aria-hidden />
      </Link>
    </span>
  );
}
