import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { browserAccount } from "@/lib/account/browser";

export const Route = createFileRoute("/login")({
  head: () => ({ meta: [{ title: "Sign in: DevStation" }] }),
  component: Login,
});

function Login() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const account = browserAccount();
  const callback = typeof window === "undefined" ? "" : `${window.location.origin}/auth/callback`;

  function rememberAttribution() {
    if (typeof window === "undefined") return;
    const source = new URLSearchParams(window.location.search).get("utm_source")?.toLowerCase() || "direct";
    const allowed = new Set(["qie", "zealy", "hackathon", "ambassador", "x", "discord", "linkedin", "direct", "other"]);
    document.cookie = `ds_source=${allowed.has(source) ? source : "other"}; Path=/; Max-Age=1800; SameSite=Lax; Secure`;
  }

  async function google() {
    if (!account) return setMessage("Account sign-in is being configured.");
    rememberAttribution();
    const { error } = await account.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: callback },
    });
    if (error) setMessage(error.message);
  }

  async function emailLink(event: React.FormEvent) {
    event.preventDefault();
    if (!account) return setMessage("Account sign-in is being configured.");
    rememberAttribution();
    const { error } = await account.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: callback },
    });
    setMessage(error ? error.message : "Check your email for a sign-in link.");
  }

  return (
    <div className="mx-auto flex min-h-[75vh] max-w-md flex-col justify-center px-6">
      <p className="font-mono text-xs uppercase tracking-widest text-primary">DevStation</p>
      <h1 className="mt-3 text-3xl font-semibold">Make something real.</h1>
      <p className="mt-3 text-sm text-muted-foreground">
        Sign in to keep your projects and conversations together. Connect a wallet when your work needs one.
      </p>
      <button type="button" onClick={google} className="mt-8 rounded border border-border px-4 py-3 text-sm hover:border-primary">
        Continue with Google
      </button>
      <form onSubmit={emailLink} className="mt-6 space-y-3">
        <label htmlFor="account-email" className="block text-sm">Or sign in with email</label>
        <input id="account-email" type="email" required autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com" className="w-full rounded border border-border bg-surface px-4 py-3 text-sm" />
        <button type="submit" className="w-full rounded bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground">
          Send sign-in link
        </button>
      </form>
      {message && <p role="status" className="mt-4 text-sm text-muted-foreground">{message}</p>}
    </div>
  );
}
