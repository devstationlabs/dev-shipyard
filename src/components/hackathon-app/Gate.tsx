import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { LogIn } from "lucide-react";
import { useMe } from "@/lib/users/client";
import { card, pill } from "./summit-styles";
import { cn } from "@/lib/utils";
import { Loading } from "@/components/shared/Loading";

/** Shows its children to signed-in accounts; others get a way to sign in
 *  that brings them back here. */
export function SignedIn({ next, children }: { next: string; children: ReactNode }) {
  const me = useMe();
  if (me.isLoading) return <Loading />;
  if (!me.data?.user)
    return (
      <div className={cn(card, "mx-auto max-w-lg p-8 text-center")}>
        <h2 className="text-xl font-medium text-foreground">Sign in to continue</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          You need a DevStation Hackathons account for this. It is free and takes a minute.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Link to="/hackathons/signin" search={{ next }} className={pill.primary}>
            <LogIn className="h-4 w-4" /> Sign in
          </Link>
          <Link to="/hackathons/signup" search={{ next }} className={pill.light}>
            Create an account
          </Link>
        </div>
      </div>
    );
  return <>{children}</>;
}
