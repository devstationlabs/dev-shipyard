import type { ReactNode } from "react";
import { X } from "lucide-react";
import { useDialog } from "@/hooks/useDialog";

/** The Wallet page's dialog frame, in the same style as Connect a Wallet. */
export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { dialogProps, titleId } = useDialog({ onClose });
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 p-4 backdrop-blur-sm">
      <div
        {...dialogProps}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded border border-border bg-surface p-5 focus:outline-none"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id={titleId} className="font-mono text-base font-bold text-foreground">
            {title}
          </h2>
          <button onClick={onClose} aria-label="Close" className="text-meta hover:text-foreground">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
