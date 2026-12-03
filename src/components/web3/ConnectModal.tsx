import { useState } from "react";
import { Plus, X } from "lucide-react";
import { useDialog } from "@/hooks/useDialog";
import { GenerateWalletDialog } from "./GenerateWalletDialog";
import { InstantWallet } from "./InstantWallet";

// The connect picker: DevStation's own wallet only, either instantly (no
// password) or protected by a password, created or imported from a phrase.
export function ConnectModal({ onClose }: { onClose: () => void }) {
  const [showGenerate, setShowGenerate] = useState(false);

  if (showGenerate) {
    return <GenerateWalletDialog onClose={onClose} />;
  }

  return <Picker onClose={onClose} onPassword={() => setShowGenerate(true)} />;
}

function Picker({ onClose, onPassword }: { onClose: () => void; onPassword: () => void }) {
  const { dialogProps, titleId } = useDialog({ onClose });
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 p-4 backdrop-blur-sm">
      <div
        {...dialogProps}
        className="w-full max-w-sm rounded border border-border bg-surface p-5 focus:outline-none"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id={titleId} className="font-mono text-base font-bold text-foreground">
            Connect a Wallet
          </h2>
          <button onClick={onClose} aria-label="Close" className="text-meta hover:text-foreground">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div className="space-y-2">
          <InstantWallet onDone={onClose} />
          <button
            onClick={onPassword}
            className="flex w-full items-center gap-3 rounded border border-border bg-background px-3 py-2.5 text-left transition hover:border-primary/50"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded bg-primary/15 text-primary">
              <Plus className="h-4 w-4" aria-hidden />
            </span>
            <span>
              <span className="block font-mono text-xs font-medium text-foreground">
                DevStation Wallet with a password
              </span>
              <span className="block font-mono text-[10.5px] text-meta">
                Password-protected, in this browser.
              </span>
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
