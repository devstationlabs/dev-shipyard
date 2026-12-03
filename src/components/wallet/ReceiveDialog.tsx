import { Check, Copy } from "lucide-react";
import { useCopy } from "@/hooks/useCopy";
import { chainConfig } from "@/lib/chains";
import { paymentUri } from "@/lib/wallet/amounts";
import { Modal } from "./Modal";
import { QrCode } from "./QrCode";

export function ReceiveDialog({
  address,
  chainId,
  name,
  onClose,
}: {
  address: string;
  chainId: number;
  name: string | null;
  onClose: () => void;
}) {
  const { copied, copy } = useCopy();
  const network = chainConfig(chainId).name;
  return (
    <Modal title="Receive" onClose={onClose}>
      <div className="flex flex-col items-center gap-4">
        <QrCode text={paymentUri(address, chainId)} label={`QR code for ${address}`} />
        {name && <div className="font-mono text-sm font-semibold text-foreground">{name}</div>}
        <div className="w-full rounded border border-border bg-background px-3 py-2 text-center font-mono text-xs break-all text-foreground">
          {address}
        </div>
        <button
          onClick={() => void copy(address, { success: "Address copied" })}
          className="inline-flex items-center gap-1.5 rounded bg-primary px-3 py-1.5 font-mono text-xs font-medium text-primary-foreground hover:bg-primary-hover"
        >
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "Copied" : "Copy address"}
        </button>
        <p className="text-center font-mono text-[10.5px] text-meta">
          Send only QIE and QIE tokens on {network} to this address. The same address works on QIE
          Mainnet and Testnet.
        </p>
      </div>
    </Modal>
  );
}
