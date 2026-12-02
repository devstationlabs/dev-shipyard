import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAccount, useBalance, useSignMessage } from "wagmi";
import { formatEther, parseEther } from "viem";
import { toast } from "sonner";
import { requestTestnetFunds, type DripSigner } from "@/lib/burner/drip-client";
import { dripMessage } from "@/lib/sponsor/drip";
import { qieTestnet, QIE_FAUCET_URL } from "@/lib/chains";

// Asking for test QIE on QIE Testnet, for whichever wallet is connected.
// Offered only while the wallet holds less than the server would top up
// (half a test QIE), so it never offers what the server will refuse. The
// DevStation wallet signs the request itself; an external wallet shows its
// own signature prompt (a signature, not a transaction: it costs nothing).

const SHOW_BELOW = parseEther("0.5");

export function useTestnetDrip() {
  const { address, connector } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const { data: balance } = useBalance({
    address,
    chainId: qieTestnet.id,
    query: { enabled: !!address, refetchInterval: 30_000 },
  });
  const needed = !!address && !!balance && balance.value < SHOW_BELOW;

  const request = async () => {
    if (!address || busy) return;
    setBusy(true);
    const id = toast.loading("Asking for test QIE for your wallet…");
    // The DevStation wallet signs inside the browser; anything else is asked.
    const sign: DripSigner | undefined =
      connector?.id === "devstation-burner"
        ? undefined
        : async (issuedAt) => ({
            address,
            signature: await signMessageAsync({ message: dripMessage({ address, issuedAt }) }),
          });
    const result = await requestTestnetFunds(sign);
    setBusy(false);
    // Balances everywhere (sidebar, start screen, the approval screen's
    // "not enough QIE" check) read again.
    void queryClient.invalidateQueries({ queryKey: ["balance"] });
    void queryClient.invalidateQueries({ queryKey: ["approval-estimate"] });
    if (result.status === "sent" && result.confirmed) {
      toast.success(`${formatEther(BigInt(result.amountWei))} test QIE is in your wallet.`, {
        id,
        description: "On QIE Testnet. Enough for many deploys.",
      });
    } else if (result.status === "sent") {
      // Sent, but its block had not arrived when the server answered.
      toast.success(`${formatEther(BigInt(result.amountWei))} test QIE sent.`, {
        id,
        description: "On QIE Testnet. It shows in your wallet once the transfer is confirmed.",
      });
      setTimeout(() => void queryClient.invalidateQueries({ queryKey: ["balance"] }), 10_000);
    } else if (result.status === "already-funded") {
      toast.success("Your wallet already has enough test QIE.", { id });
    } else {
      toast.info("No test QIE sent", {
        id,
        duration: 12_000,
        description: result.message,
        action: {
          label: "QIE faucet",
          onClick: () => window.open(result.faucetPage ?? QIE_FAUCET_URL, "_blank", "noopener"),
        },
      });
    }
  };

  return { needed, busy, request };
}
