import { useEffect, useRef } from "react";
import { useAccount } from "wagmi";
import { revokeGrant } from "@/lib/agent-access/grant";

/**
 * Signs the wallet grant out when the wallet that earned it goes away: it
 * disconnects, or the connection switches to another account. The server
 * then revokes every grant that wallet holds (api.access.ts DELETE), so a
 * copy of the cookie stops working as well.
 *
 * Only a wallet that was CONNECTED counts: the reconnect after a page load
 * starts from nothing, so it never signs anyone out.
 */
export function useGrantRevocation(): void {
  const { address, status } = useAccount();
  const signedIn = useRef<string | null>(null);

  useEffect(() => {
    if (status === "connected" && address) {
      const previous = signedIn.current;
      signedIn.current = address.toLowerCase();
      if (previous && previous !== signedIn.current) void revokeGrant(previous);
      return;
    }
    if (status === "disconnected" && signedIn.current) {
      const previous = signedIn.current;
      signedIn.current = null;
      void revokeGrant(previous);
    }
  }, [address, status]);
}
