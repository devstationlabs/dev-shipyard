import { useEffect, useState } from "react";
import { useAccount, useBalance } from "wagmi";
import { formatEther } from "viem";
import { Check, Wallet } from "lucide-react";
import { InstantWallet } from "@/components/web3/InstantWallet";
import { ConnectModal } from "@/components/web3/ConnectModal";
import { TestnetDripButton } from "@/components/web3/TestnetDripButton";
import { WalletText } from "@/components/builder/BuilderName";
import { qieTestnet } from "@/lib/chains";
import { cn } from "@/lib/utils";

// The wallet, first: one click for a test wallet, or what is connected and
// its test QIE (with "Get 1 test QIE" when it needs some). Used on the start
// screen and the tutorials workspace.

/** The wallet, first: one click for a funded test wallet, or what is connected. */
export function WalletStep({ className }: { className?: string }) {
  const { address, isConnected } = useAccount();
  const [mounted, setMounted] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  useEffect(() => setMounted(true), []);
  const { data: balance } = useBalance({
    address,
    chainId: qieTestnet.id,
    query: { enabled: !!address, refetchInterval: 10_000 },
  });

  // Server and first render: a neutral placeholder of the same height, so the
  // wallet (which only exists in this browser) does not cause a mismatch.
  if (!mounted) {
    return (
      <div className={cn("mt-8 h-[92px] rounded border border-border bg-surface", className)} />
    );
  }

  if (isConnected && address) {
    const qie = balance ? Number(formatEther(balance.value)) : null;
    return (
      <div
        className={cn(
          "mt-8 flex flex-wrap items-center gap-3 rounded border border-success/40 bg-success/5 px-4 py-3",
          className,
        )}
      >
        <span className="flex h-8 w-8 items-center justify-center rounded bg-success/15 text-success">
          <Check className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-mono text-xs font-semibold text-foreground">Your wallet is ready</p>
          <p className="truncate font-mono text-[11px] text-muted-foreground">
            <WalletText address={address} />
            {qie !== null && (
              <>
                {" · "}
                {qie.toLocaleString(undefined, { maximumFractionDigits: 4 })} test QIE on QIE
                Testnet
              </>
            )}
          </p>
        </div>
        <TestnetDripButton />
      </div>
    );
  }

  return (
    <div className={cn("mt-8 rounded border border-border bg-surface p-4", className)}>
      <div className="flex items-start gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-surface-2 text-muted-foreground">
          <Wallet className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-mono text-xs font-semibold text-foreground">First, a wallet</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            It holds what you deploy. One click makes one in this browser; free test QIE for gas is
            one more click.
          </p>
          <div className="mt-3 max-w-md">
            <InstantWallet onDone={() => {}} />
          </div>
          <button
            onClick={() => setConnectOpen(true)}
            className="mt-2 font-mono text-[11px] text-muted-foreground hover:text-primary"
          >
            I already have QIE Wallet or MetaMask
          </button>
        </div>
      </div>
      {connectOpen && <ConnectModal onClose={() => setConnectOpen(false)} />}
    </div>
  );
}
