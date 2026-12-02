import { Link } from "@tanstack/react-router";
import { LogIn, Wallet } from "lucide-react";
import { useMe } from "@/lib/users/client";

/** Shown to visitors who are not signed in (to register, enter or judge, an
 *  account is needed), and to signed-in people with no payout wallet linked. */
export function SignInHint({ eventId }: { viewer?: string | null; eventId?: string }) {
  const me = useMe();
  if (me.isLoading) return null;
  const user = me.data?.user;
  const next = eventId ? `/hackathons/${eventId}` : "/hackathons";
  if (!user) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface px-5 py-3.5 text-sm text-muted-foreground shadow-sm">
        <span className="flex-1">
          Sign in to register, form a team and submit. New here? You can create a free account from
          there.
        </span>
        <Link
          to="/hackathons/signin"
          search={{ next }}
          className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 font-semibold text-primary-foreground hover:bg-primary-hover"
        >
          <LogIn className="h-3.5 w-3.5" /> Sign in
        </Link>
      </div>
    );
  }
  if (!user.wallet) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface px-5 py-3.5 text-sm text-muted-foreground shadow-sm">
        <Wallet className="h-4 w-4 text-primary" />
        <span className="flex-1">
          Link a payout wallet to receive prizes and have your deploys checked.
        </span>
        <Link
          to="/hackathons/account"
          className="rounded-full border border-border px-4 py-2 font-medium text-foreground hover:bg-surface-2"
        >
          Link a wallet
        </Link>
      </div>
    );
  }
  return null;
}
