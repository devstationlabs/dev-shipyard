import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { Copy, Check, Wallet, LogOut, Fuel } from "lucide-react";
import { useAccount, useBalance, useDisconnect } from "wagmi";
import { truncateAddress } from "@/lib/wallet";
import { gasLink, qieTestnet } from "@/lib/chains";
import { TestnetDripButton } from "./TestnetDripButton";
import { useActiveChain } from "@/hooks/useActiveChain";
import { useQusdcBalance } from "@/hooks/useQusdc";
import { ConnectModal } from "./ConnectModal";
import { useQieName } from "@/hooks/useQieIdentity";

// Native balance below this (in QIE) is treated as "too low for gas".
const LOW_GAS_THRESHOLD = 0.01;

// Sidebar wallet section: connect via QIE Wallet / MetaMask / generated wallet,
// then show live native balance, QUSDC reference balance, and a get-gas link.
/** compact: the address chip only, for toolbars (the sidebar has the rest). */
export function WalletPanel({ compact = false }: { compact?: boolean } = {}) {
  const { address, isConnected } = useAccount();
  const { chainId } = useActiveChain();
  const { disconnect } = useDisconnect();
  const { data: balance } = useBalance({
    address,
    chainId,
    query: { enabled: isConnected, refetchInterval: 30_000 },
  });
  const qusdc = useQusdcBalance(address, chainId);
  // The connected wallet by its .qie name, when it holds one.
  const qieName = useQieName(address);
  const [copied, setCopied] = useState(false);
  const [showConnect, setShowConnect] = useState(false);
  // The wallet reconnects in the browser, sometimes before the page has
  // hydrated: render the server's "Connect" state until mounted, so the two
  // agree, then the real one.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const copyAddr = () => {
    if (!address) return;
    navigator.clipboard.writeText(address);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (!mounted || !isConnected || !address) {
    return (
      <>
        <button
          onClick={() => setShowConnect(true)}
          className={cn(
            "flex items-center justify-center gap-1.5 whitespace-nowrap rounded bg-primary px-3 py-1.5 font-mono text-xs font-medium text-primary-foreground hover:bg-primary-hover",
            compact ? "shrink-0" : "w-full",
          )}
        >
          <Wallet className="h-3.5 w-3.5" /> {compact ? "Connect" : "Connect Wallet"}
        </button>
        {showConnect && <ConnectModal onClose={() => setShowConnect(false)} />}
      </>
    );
  }

  const lowGas = balance ? Number(balance.formatted) < LOW_GAS_THRESHOLD : false;
  const gas = gasLink(chainId);

  const chip = (
    <button
      onClick={copyAddr}
      className={cn(
        "group flex items-center gap-2 rounded border border-border bg-background px-2 py-1.5 text-left transition hover:border-primary/50",
        compact ? "max-w-[180px] shrink-0" : "w-full",
      )}
    >
      <span className="h-2 w-2 shrink-0 rounded-full bg-success" />
      <span className="min-w-0 truncate font-mono text-xs text-foreground" title={address}>
        {qieName ? qieName.full : truncateAddress(address)}
      </span>
      {copied ? (
        <Check className="ml-auto h-3 w-3 shrink-0 text-success" />
      ) : (
        <Copy className="ml-auto h-3 w-3 shrink-0 text-meta group-hover:text-muted-foreground" />
      )}
    </button>
  );
  if (compact) return chip;

  return (
    <>
      {chip}

      <div className="mt-2 space-y-1 font-mono text-[10.5px]">
        <div className="flex items-center justify-between">
          <span className="text-meta">{balance?.symbol ?? "-"}</span>
          <span className="text-muted-foreground">
            {balance ? Number(balance.formatted).toFixed(4) : "…"}
          </span>
        </div>
        {qusdc && (
          <div className="flex items-center justify-between">
            <span className="text-meta">QUSDC</span>
            <span className="text-muted-foreground">{qusdc.formatted}</span>
          </div>
        )}
      </div>

      {/* One row: free test QIE (testnet) or where to get QIE (mainnet, when
          low) on the left, Disconnect on the right. */}
      <div className="mt-2 flex items-center gap-2">
        {chainId === qieTestnet.id ? (
          <TestnetDripButton compact />
        ) : (
          lowGas && (
            <a
              href={gas.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded border border-warning/40 bg-warning/10 px-2 py-1 font-mono text-[10.5px] text-warning hover:bg-warning/20"
            >
              <Fuel className="h-3 w-3" /> {gas.label}
            </a>
          )
        )}
        <button
          onClick={() => disconnect()}
          className="ml-auto flex items-center gap-1 font-mono text-[10.5px] text-meta hover:text-danger"
        >
          <LogOut className="h-3 w-3" /> Disconnect
        </button>
      </div>
    </>
  );
}
