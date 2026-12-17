import { TxApprovalDialog } from "./TxApprovalDialog";
import { addReview } from "@/lib/web3/external-review";
import { useEffect, useRef, type ReactNode } from "react";
import { WagmiProvider, useAccount, useConnect, useDisconnect, useSignMessage } from "wagmi";
import { toast } from "sonner";
import { wagmiConfig } from "@/lib/wagmi";
import { setGrantSigner } from "@/lib/agent-access/grant";
import { useGrantRevocation } from "@/hooks/useGrantRevocation";
import { useBurner } from "@/lib/burner/store";
import { useNetworkPref } from "@/lib/active-chain";
import { resumePendingTxs, setProjectsChangedHandler } from "@/lib/tx-tracker";
import { resumePendingRemixTxs, useRemixActivity } from "@/lib/remix-ide/activity";
import { useProjects } from "@/lib/data/projects";
import { hasBurnerSession, touchBurnerSession, isBurnerSessionIdle } from "@/lib/burner/session";

// Auto-locks the burner wallet after the configured unlock window of no
// tracked activity (see UNLOCK_OPTIONS in burner/session.ts) -
// see session.ts's header comment for why this exists (the decrypted
// mnemonic otherwise sits in sessionStorage indefinitely for as long as the
// tab is open). Runs only while the burner is actually unlocked.
const ACTIVITY_EVENTS = ["mousedown", "keydown", "touchstart", "wheel"] as const;
const IDLE_CHECK_INTERVAL_MS = 30_000;

function BurnerIdleLock() {
  const unlocked = useBurner((s) => s.unlocked);
  const lock = useBurner((s) => s.lock);

  useEffect(() => {
    if (!unlocked) return;
    const onActivity = () => touchBurnerSession();
    for (const evt of ACTIVITY_EVENTS) window.addEventListener(evt, onActivity, { passive: true });
    const onVisible = () => {
      if (document.visibilityState === "visible") touchBurnerSession();
    };
    document.addEventListener("visibilitychange", onVisible);

    const interval = setInterval(() => {
      if (isBurnerSessionIdle()) lock();
    }, IDLE_CHECK_INTERVAL_MS);

    return () => {
      for (const evt of ACTIVITY_EVENTS) window.removeEventListener(evt, onActivity);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(interval);
    };
  }, [unlocked, lock]);

  return null;
}

// On mount, restore the in-app generated (burner) wallet from its session so it
// survives refreshes. Injected wallets (QIE Wallet / MetaMask) are restored by
// wagmi's own reconnectOnMount + localStorage persistence.
function WalletAutoReconnect() {
  const restoreSession = useBurner((s) => s.restoreSession);
  const { connect, connectors } = useConnect();
  const { isConnected } = useAccount();
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    // hasBurnerSession is the cheap synchronous check; restoring actually
    // decrypts, so the connect MUST wait for it. Connecting first would reach a
    // connector with no account and throw "No burner wallet unlocked", which
    // is what made a refresh ask for the password again.
    // Promote the vault's real presence/address now that localStorage is
    // readable. Kept before the session restore so the UI never shows "no
    // wallet" for a frame when one exists.
    useBurner.getState().refresh();
    if (!hasBurnerSession()) return;
    void (async () => {
      await restoreSession();
      if (isConnected) return;
      const burner = connectors.find((c) => c.id === "devstation-burner");
      if (burner) connect({ connector: burner });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}

// Web3 provider. The app already owns a QueryClient (provided in __root.tsx);
// wagmi reuses that QueryClientProvider, so this only adds Wagmi. wagmiConfig
// has ssr:true so SSR/hydration is safe, persists to localStorage, and
// reconnectOnMount restores the last wallet after a refresh.
// Applies the persisted network preference once, after mount. The store
// deliberately starts on DEFAULT_WORK_CHAIN so SSR and the first client render
// agree; this is what promotes it to the user's actual saved chain.
function NetworkPrefHydrator() {
  const hydrate = useNetworkPref((s) => s.hydrate);
  useEffect(() => {
    hydrate();
  }, [hydrate]);
  return null;
}

// Transactions sent before a refresh, or from a page since left, are followed
// to their receipt here, on every page (see lib/tx-tracker.ts).
function TxResumer() {
  useEffect(() => {
    setProjectsChangedHandler(() => useProjects.getState().hydrate());
    resumePendingTxs();
    useRemixActivity.getState().hydrate();
    resumePendingRemixTxs();
  }, []);
  return null;
}

// Registers the connected wallet with the access-grant helper.
//
// The endpoints that spend the operator's money -- starting an agent run,
// building, publishing -- ask for one signature and then carry an httpOnly
// cookie. Several of their callers are plain modules with no React context
// (appgen/build.ts is the clearest), so the signer is registered here once
// rather than threaded through them.
function GrantSigner() {
  const { address, chainId } = useAccount();
  const { signMessageAsync } = useSignMessage();
  // Disconnecting or switching account signs the old wallet's grant out.
  useGrantRevocation();

  useEffect(() => {
    setGrantSigner({
      address: address ?? null,
      sign: address ? (args) => signMessageAsync(args) : null,
      chainId: chainId ?? null,
    });
    // Disconnecting has to clear it, or a later call would sign with a wallet
    // the user has already put away.
    return () => setGrantSigner({ address: null, sign: null });
  }, [address, chainId, signMessageAsync]);

  return null;
}

// MetaMask, QIE Wallet and other browser wallets: DevStation's review screen
// before the wallet's own confirmation (see lib/web3/external-review.ts). The
// built-in wallet already asks on that screen, so it is left alone.
function ExternalWalletReview() {
  // Wrapped as soon as a connector exists, reconnecting included: a wallet
  // client created while reconnecting binds the provider's request function,
  // so waiting for "connected" could leave that client unreviewed.
  const { connector } = useAccount();
  const { disconnect } = useDisconnect();
  useEffect(() => {
    if (!connector || connector.id === "devstation-burner") return;
    let cancelled = false;
    // A wallet whose provider cannot be reached or wrapped would sign with no
    // DevStation review at all. Say so and put it away rather than carry on
    // unreviewed.
    const refuse = (reason: unknown) => {
      if (cancelled) return;
      console.error("[devstation] wallet review could not be attached:", reason);
      toast.error(`${connector.name} was disconnected`, {
        description:
          "DevStation could not attach its transaction review to this wallet. Reconnect it, or use the DevStation Wallet.",
      });
      disconnect({ connector });
    };
    void connector
      .getProvider()
      .then((provider) => {
        if (cancelled) return;
        if (!addReview(provider, connector.name)) refuse(new Error("provider has no request()"));
      })
      .catch(refuse);
    return () => {
      cancelled = true;
    };
  }, [connector, disconnect]);
  return null;
}

export function Web3Provider({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={wagmiConfig} reconnectOnMount>
      <NetworkPrefHydrator />
      <TxResumer />
      <GrantSigner />
      <WalletAutoReconnect />
      <BurnerIdleLock />
      <TxApprovalDialog />
      <ExternalWalletReview />
      {children}
    </WagmiProvider>
  );
}
