import { useState } from "react";
import { useAccount } from "wagmi";
import { LogIn } from "lucide-react";
import { ensureGrant } from "@/lib/agent-access/grant";
import { useRefreshHackathon } from "@/lib/hackathons/client";

/** Shown when a wallet is connected but this browser has not signed in yet:
 *  the server cannot tell who is looking until it has, so organiser tools,
 *  drafts and your own entry stay hidden. One signature, no gas. */
export function SignInHint({ viewer, eventId }: { viewer: string | null; eventId?: string }) {
  const { isConnected } = useAccount();
  const refresh = useRefreshHackathon();
  const [busy, setBusy] = useState(false);
  if (!isConnected || viewer) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded border border-border bg-surface px-3 py-2 font-mono text-[11px] text-muted-foreground">
      <span className="flex-1">
        Sign in to see your entries, drafts and organiser tools. It costs no gas.
      </span>
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            if (await ensureGrant()) refresh(eventId);
          } finally {
            setBusy(false);
          }
        }}
        className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-foreground hover:border-primary disabled:opacity-50"
      >
        <LogIn className="h-3 w-3" /> Sign in
      </button>
    </div>
  );
}
