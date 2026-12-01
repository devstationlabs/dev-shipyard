import { useState } from "react";
import { useConnect } from "wagmi";
import { Loader2, Zap } from "lucide-react";
import { toast } from "sonner";
import { useBurner } from "@/lib/burner/store";
import { useNetworkPref } from "@/lib/active-chain";
import { qieTestnet } from "@/lib/chains";
import { cn } from "@/lib/utils";

// "Start instantly": a wallet in this browser, on QIE Testnet, in one click.
// No sign-up, no extension, no password or seed phrase to deal with first; the
// wallet menu offers to secure it later. Free test QIE for gas is a separate
// click ("Get 1 test QIE"), so it only goes to wallets that will use it.

type Step = "idle" | "creating";

export function InstantWallet({ onDone }: { onDone: () => void }) {
  const burner = useBurner();
  const { connectors, connect } = useConnect();
  const setPreferred = useNetworkPref((s) => s.setPreferred);
  const [step, setStep] = useState<Step>("idle");
  const [error, setError] = useState<string | null>(null);

  const connectBurner = () => {
    const c = connectors.find((x) => x.id === "devstation-burner");
    if (c) connect({ connector: c, chainId: qieTestnet.id });
  };

  // An instant wallet already here (paused, or unlocked but not connected)
  // comes back instead of a new one replacing it.
  const resumable = burner.exists && burner.quick;
  // An ordinary password wallet already lives here: its own unlock flow.
  if (burner.exists && !burner.quick) return null;

  const start = async () => {
    setError(null);
    setStep("creating");
    try {
      // Testnet: the network this wallet is funded on, and the one to build on.
      setPreferred(qieTestnet.id);
      if (resumable) {
        if (!burner.unlocked) await burner.reconnectInstant();
      } else {
        await burner.createInstantWallet();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The wallet could not be created.");
      setStep("idle");
      return;
    }
    // Connecting closes the wallet picker, so the result is reported as a
    // notification that outlives it.
    connectBurner();
    setStep("idle");
    onDone();
    toast.success(
      resumable
        ? "Welcome back: your instant wallet is connected on QIE Testnet."
        : "Your wallet is ready on QIE Testnet.",
      {
        description:
          "Need gas? Press “Get 1 test QIE” in the wallet panel: it is free. Secure the wallet with a password from Settings before using it for anything of value.",
        duration: 10_000,
      },
    );
  };

  const busy = step !== "idle";
  return (
    <div>
      <button
        onClick={() => void start()}
        disabled={busy}
        className={cn(
          "flex w-full items-center gap-3 rounded border border-primary/60 bg-primary/10 px-3 py-3 text-left transition hover:bg-primary/15",
          busy && "cursor-wait",
        )}
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-primary text-primary-foreground">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
        </span>
        <span className="min-w-0">
          <span className="block font-mono text-xs font-semibold text-foreground">
            {step === "creating"
              ? "Creating your wallet…"
              : resumable
                ? "Continue with your instant wallet"
                : "Start instantly"}
          </span>
          <span className="block text-[11px] text-muted-foreground">
            {resumable
              ? "The wallet you started in this browser, back on QIE Testnet."
              : "No sign-up. A wallet in this browser, on QIE Testnet, in one click."}
          </span>
        </span>
      </button>
      {error && <p className="mt-2 text-[11px] text-destructive">{error}</p>}
    </div>
  );
}
