import { useEffect, useState } from "react";
import { useAccount, useSignMessage } from "wagmi";
import { browserAccount } from "@/lib/account/browser";
import { usePrivyUi } from "./privy-loader";

type LinkedWallet = { id: string; address: string; verified_at: string };

export function AccountSettings() {
  const [email, setEmail] = useState<string | null>(null);
  const [wallets, setWallets] = useState<LinkedWallet[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const privyUi = usePrivyUi();
  const PrivyAccountControls = privyUi?.PrivyAccountControls;
  const PasskeySettings = privyUi?.PasskeySettings;

  useEffect(() => {
    const client = browserAccount();
    void client?.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? null));
    void fetch("/api/wallets").then(async (response) => {
      if (response.ok) setWallets((await response.json() as { wallets: LinkedWallet[] }).wallets);
    });
  }, []);

  async function linkWallet() {
    if (!address) return;
    setBusy(true);
    setNotice("");
    try {
      const challengeResponse = await fetch("/api/wallets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address }) });
      const challenge = await challengeResponse.json() as { challengeId?: string; message?: string; error?: string };
      if (!challengeResponse.ok || !challenge.message || !challenge.challengeId) throw new Error(challenge.error || "Could not prepare wallet verification");
      const signature = await signMessageAsync({ message: challenge.message });
      const verifyResponse = await fetch("/api/wallets", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ address, challengeId: challenge.challengeId, signature }) });
      const verified = await verifyResponse.json() as { wallet?: LinkedWallet; error?: string };
      if (!verifyResponse.ok || !verified.wallet) throw new Error(verified.error || "Wallet verification failed");
      setWallets((current) => [verified.wallet!, ...current.filter((wallet) => wallet.id !== verified.wallet?.id)]);
      setNotice("Wallet linked to your account.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Wallet verification failed");
    } finally { setBusy(false); }
  }

  return <div className="space-y-5 text-sm">
    {email ? <div className="flex flex-wrap items-center justify-between gap-3"><p>Signed in as <strong>{email}</strong></p>{import.meta.env.VITE_PRIVY_APP_ID && PrivyAccountControls && <PrivyAccountControls />}</div>
      : <p><a href="/login" className="text-primary underline">Sign in</a> to save projects and conversations across devices.</p>}
    {email && import.meta.env.VITE_PRIVY_APP_ID && PasskeySettings && <PasskeySettings />}
    {email && <div className="border-t border-border pt-4">
      <p className="font-medium">Linked wallets</p>
      <p className="mt-1 text-muted-foreground">Connect a wallet only when you need to authorize blockchain work. Signing to link it does not send a transaction.</p>
      {wallets.length > 0 && <ul className="mt-3 space-y-1 font-mono text-xs">{wallets.map((wallet) => <li key={wallet.id} className="break-all">{wallet.address}</li>)}</ul>}
      {isConnected && <button type="button" disabled={busy} onClick={linkWallet} className="mt-4 border border-primary px-3 py-2 text-primary disabled:opacity-50">{busy ? "Check your wallet…" : "Link connected wallet"}</button>}
      {notice && <p role="status" className="mt-3 text-muted-foreground">{notice}</p>}
    </div>}
  </div>;
}
