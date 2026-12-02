import { Link } from "@tanstack/react-router";
import { WalletText } from "@/components/builder/BuilderName";
import { DELETED_USER } from "@/lib/users/client";
import { usePerson } from "@/lib/hackathons/people-client";
import { cn } from "@/lib/utils";

/** Someone in the hackathon app: an account shown by name, linking to their
 *  profile; a bare wallet (older entries) by its .qie name or address. An
 *  account that no longer exists (deleted) shows as "Deleted user", unlinked. */
export function Person({
  address,
  className,
  plain,
}: {
  address: string;
  className?: string;
  /** Text only, for use inside another link. */
  plain?: boolean;
}) {
  const isAccount = /^u_[a-z0-9]{4,40}$/.test(address);
  const profile = usePerson(isAccount ? address : "");
  if (!isAccount) return <WalletText address={address} className={className} />;
  if (profile.data === null)
    return <span className={cn("italic text-meta", className)}>{DELETED_USER}</span>;
  if (plain) return <span className={className}>{profile.data?.name ?? "…"}</span>;
  return (
    <Link
      to="/hackathons/u/$userId"
      params={{ userId: address }}
      className={cn("hover:underline", className)}
    >
      {profile.data?.name ?? "…"}
    </Link>
  );
}
