import { useEffect, useState, type ReactNode } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { browserAccount } from "@/lib/account/browser";

/** Keep the existing RLS-backed application session synchronized with Privy. */
export function PrivySessionGate({ children }: { children: ReactNode }) {
  const { ready, authenticated, user, getAccessToken, logout } = usePrivy();
  const [session, setSession] = useState<"checking" | "ready" | "error">("checking");
  const [message, setMessage] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!ready) return;
    let alive = true;
    setSession("checking");
    if (!authenticated || !user) {
      // Keep existing Supabase sessions working during the Privy migration.
      // An explicit Sign out clears both sessions below.
      setSession("ready");
      return () => { alive = false; };
    }
    void (async () => {
      try {
        const token = await getAccessToken();
        if (!token) throw new Error("Your Privy session has expired. Sign in again.");
        const response = await fetch("/api/privy-session", { method: "POST", headers: { authorization: `Bearer ${token}` } });
        const result = await response.json() as { error?: string };
        if (!response.ok) throw new Error(result.error || "Could not start your account session");
        if (alive) setSession("ready");
      } catch (error) {
        if (alive) { setMessage(error instanceof Error ? error.message : "Sign-in failed"); setSession("error"); }
      }
    })();
    return () => { alive = false; };
  }, [ready, authenticated, user?.id, getAccessToken, attempt]);

  if (!ready || session === "checking") return <div role="status" className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">Preparing your workspace…</div>;
  if (session === "error") return <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-6 text-sm">
    <h1 className="text-xl font-semibold">Account sign-in needs attention</h1><p role="alert" className="text-muted-foreground">{message}</p>
    <div className="flex gap-4"><button className="text-primary underline" onClick={() => setAttempt((count) => count + 1)}>Try again</button>
      <button className="text-muted-foreground underline" onClick={() => void (async () => {
        await browserAccount()?.auth.signOut({ scope: "local" });
        await logout();
      })()}>Sign out</button></div>
  </div>;
  return <>{children}</>;
}
