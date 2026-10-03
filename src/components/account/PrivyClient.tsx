import { useEffect, useState, type ReactNode } from "react";
import { PrivyProvider, usePrivy } from "@privy-io/react-auth";
import { browserAccount } from "@/lib/account/browser";
import { PrivySessionGate } from "./PrivySessionGate";

/** Browser-only: keeps the large Privy UI SDK out of Netlify's SSR bundle. */
export function PrivyConsole({ appId, children }: { appId: string; children: ReactNode }) {
  return <PrivyProvider appId={appId} config={{ loginMethods: ["google", "email", "passkey"],
    embeddedWallets: { ethereum: { createOnLogin: "off" }, solana: { createOnLogin: "off" } } }}>
    <PrivySessionGate>{children}</PrivySessionGate>
  </PrivyProvider>;
}

export function PrivyLogin() {
  const { ready, authenticated, login } = usePrivy();
  useEffect(() => { if (ready && authenticated) window.location.replace("/agent"); }, [ready, authenticated]);
  const start = (method: "google" | "email" | "passkey") => {
    const source = new URLSearchParams(window.location.search).get("utm_source")?.toLowerCase() || "direct";
    const allowed = new Set(["qie", "zealy", "hackathon", "ambassador", "x", "discord", "linkedin", "direct", "other"]);
    document.cookie = `ds_source=${allowed.has(source) ? source : "other"}; Path=/; Max-Age=1800; SameSite=Lax; Secure`;
    login({ loginMethods: [method] });
  };
  return <div className="mx-auto flex min-h-[75vh] max-w-md flex-col justify-center px-6">
    <p className="font-mono text-xs uppercase tracking-widest text-primary">DevStation</p>
    <h1 className="mt-3 text-3xl font-semibold">Make something real.</h1>
    <p className="mt-3 text-sm text-muted-foreground">Sign in to keep your projects and conversations together. Connect a wallet only when your work needs one.</p>
    <button type="button" disabled={!ready} onClick={() => start("google")} className="mt-8 border border-border px-4 py-3 text-sm hover:border-primary disabled:opacity-50">Continue with Google</button>
    <button type="button" disabled={!ready} onClick={() => start("email")} className="mt-3 border border-border px-4 py-3 text-sm hover:border-primary disabled:opacity-50">Continue with email</button>
    <button type="button" disabled={!ready} onClick={() => start("passkey")} className="mt-3 px-4 py-3 text-sm text-primary hover:underline disabled:opacity-50">Sign in with a passkey</button>
    <p className="mt-6 text-xs text-muted-foreground">You can create a passkey after signing in with Google or email.</p>
  </div>;
}

export function PrivyAccountControls() {
  const { logout } = usePrivy();
  async function signOut() {
    await browserAccount()?.auth.signOut({ scope: "local" });
    await logout();
    window.location.assign("/agent");
  }
  return <button type="button" onClick={() => void signOut()} className="text-muted-foreground underline hover:text-foreground">Sign out</button>;
}

export function PasskeySettings() {
  const { user, linkPasskey } = usePrivy();
  const hasPasskey = user?.linkedAccounts.some((account) => account.type === "passkey") ?? false;
  return <div className="border-t border-border pt-4">
    <p className="font-medium">Passkey</p>
    <p className="mt-1 text-muted-foreground">Use your device’s screen lock, fingerprint, or face recognition to sign in next time.</p>
    {hasPasskey ? <p className="mt-3 text-primary">A passkey is linked to your account.</p> :
      <button type="button" onClick={() => linkPasskey()} className="mt-4 border border-primary px-3 py-2 text-primary">Create a passkey</button>}
  </div>;
}

export function PasskeyNudge() {
  const { user, linkPasskey } = usePrivy();
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => { setDismissed(sessionStorage.getItem("devstation-passkey-dismissed") === "1"); }, []);
  if (!user || dismissed || user.linkedAccounts.some((linked) => linked.type === "passkey")) return null;
  return <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border border-border px-4 py-3 text-sm">
    <p className="flex-1 text-muted-foreground">Make your next sign-in easier with a passkey on this device.</p>
    <button type="button" onClick={() => linkPasskey()} className="font-medium text-primary hover:underline">Create passkey</button>
    <button type="button" onClick={() => { sessionStorage.setItem("devstation-passkey-dismissed", "1"); setDismissed(true); }} className="text-muted-foreground hover:text-foreground">Later</button>
  </div>;
}
