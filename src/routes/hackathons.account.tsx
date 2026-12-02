import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { useAccount } from "wagmi";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Trash2, Unlink, Wallet } from "lucide-react";
import { ME_KEY, authAction, useMe, useRefreshMe } from "@/lib/users/client";
import type { SelfView } from "@/lib/users/model";
import { ensureGrant } from "@/lib/agent-access/grant";
import { ConnectModal } from "@/components/web3/ConnectModal";
import { WalletText } from "@/components/builder/BuilderName";
import { Uploads } from "@/components/hackathon-app/Uploads";

export const Route = createFileRoute("/hackathons/account")({
  head: () => ({ meta: [{ title: "Your account · DevStation Hackathons" }] }),
  component: AccountPage,
});

const input =
  "w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-meta focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary";

function AccountPage() {
  const me = useMe();
  const navigate = useNavigate();
  const user = me.data?.user;
  useEffect(() => {
    if (me.data && !user)
      navigate({ to: "/hackathons/signin", search: { next: "/hackathons/account" } });
  }, [me.data, user, navigate]);
  if (!user) return <p className="px-6 py-16 text-center text-sm text-meta">Loading…</p>;
  return (
    <div className="mx-auto max-w-3xl space-y-8 px-4 py-10 sm:px-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Your account</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Signed in as <span className="text-foreground">{user.email}</span>.{" "}
          <Link
            to="/hackathons/u/$userId"
            params={{ userId: user.id }}
            className="text-primary hover:underline"
          >
            View your public profile
          </Link>
        </p>
      </div>
      <ProfileForm user={user} />
      <WalletCard user={user} />
      <Uploads />
      <DeleteAccount />
    </div>
  );
}

/** Deleting the account: the password again (a session alone is not enough)
 *  and DELETE typed out, then signed out and sent home. */
function DeleteAccount() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = password.length > 0 && confirm === "DELETE";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await authAction("delete-account", { password, confirm });
      // Home first: this page sends signed-out visitors to the sign-in page.
      await navigate({ to: "/hackathons" });
      qc.setQueryData(ME_KEY, { user: null, mailReady: true });
      void qc.invalidateQueries();
      toast.success("Your account has been deleted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the account.");
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      className="space-y-4 rounded-2xl border border-danger/40 bg-danger/5 p-5 shadow-sm"
    >
      <h2 className="flex items-center gap-2 font-semibold text-danger">
        <Trash2 className="h-4 w-4" /> Delete account
      </h2>
      <div className="space-y-2 text-sm text-muted-foreground">
        <p>
          This can't be undone. Your profile, email and password are erased, and you are signed out
          everywhere. You can sign up again with the same email later, as a new account.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Projects you own are deleted with their screenshots and builds; you leave the teams of
            other people's projects.
          </li>
          <li>Every image you uploaded is deleted, wherever it is shown.</li>
          <li>
            Hackathon entries are withdrawn where the event still allows it. Entries that have been
            judged (after the deadline, or a winner) stay for the record, under "Deleted user".
          </li>
          <li>Your comments stay, shown as written by "Deleted user".</li>
        </ul>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="del-password" className="mb-1 block text-xs font-medium text-foreground">
            Your password
          </label>
          <input
            id="del-password"
            type="password"
            autoComplete="current-password"
            className={input}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="del-confirm" className="mb-1 block text-xs font-medium text-foreground">
            Type DELETE to confirm
          </label>
          <input
            id="del-confirm"
            autoComplete="off"
            spellCheck={false}
            className={input}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="DELETE"
          />
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={!ready || busy}
        className="inline-flex items-center gap-2 rounded-full bg-danger px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} Delete my account
      </button>
    </form>
  );
}

function ProfileForm({ user }: { user: SelfView }) {
  const refresh = useRefreshMe();
  const [form, setForm] = useState({
    name: user.name,
    headline: user.profile.headline,
    location: user.profile.location,
    github: user.profile.github,
    website: user.profile.website,
    bio: user.profile.bio,
    skills: user.profile.skills.join(", "),
    student: user.profile.student,
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await authAction("profile", {
        profile: {
          ...form,
          skills: form.skills
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        },
      });
      await refresh();
      toast.success("Profile saved");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save");
    } finally {
      setBusy(false);
    }
  };

  const field = (id: keyof typeof form, label: string, props: Record<string, unknown> = {}) => (
    <div>
      <label htmlFor={`p-${id}`} className="mb-1 block text-xs font-medium text-foreground">
        {label}
      </label>
      <input
        id={`p-${id}`}
        className={input}
        value={form[id] as string}
        onChange={(e) => set(id)(e.target.value)}
        {...props}
      />
    </div>
  );

  return (
    <form
      onSubmit={save}
      className="space-y-4 rounded-2xl border border-border bg-surface shadow-sm p-5"
    >
      <h2 className="font-semibold text-foreground">Profile</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        {field("name", "Full name", { autoComplete: "name", required: true })}
        {field("headline", "Headline", { placeholder: "Solidity developer, founder…" })}
        {field("location", "Location")}
        {field("github", "GitHub username")}
        {field("website", "Website", { placeholder: "https://" })}
        {field("skills", "Skills (comma-separated)", { placeholder: "solidity, react, design" })}
      </div>
      <div>
        <label htmlFor="p-bio" className="mb-1 block text-xs font-medium text-foreground">
          About you
        </label>
        <textarea
          id="p-bio"
          rows={4}
          className={input}
          value={form.bio}
          onChange={(e) => set("bio")(e.target.value)}
        />
      </div>
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          checked={form.student}
          onChange={(e) => set("student")(e.target.checked)}
        />
        I'm a student
      </label>
      <button
        type="submit"
        disabled={busy}
        className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-60"
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save profile
      </button>
    </form>
  );
}

/** Linking a wallet: connect it, sign DevStation's sign-in message once (no
 *  gas, proves you hold it), then it is tied to this account. */
function WalletCard({ user }: { user: SelfView }) {
  const refresh = useRefreshMe();
  const { address, isConnected } = useAccount();
  const [connect, setConnect] = useState(false);
  const [busy, setBusy] = useState(false);

  const link = async () => {
    if (!isConnected) return setConnect(true);
    setBusy(true);
    try {
      if (!(await ensureGrant())) {
        toast.error("The wallet did not sign, so it was not linked.");
        return;
      }
      await authAction("link-wallet");
      await refresh();
      toast.success("Wallet linked");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not link the wallet");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-surface shadow-sm p-5">
      <h2 className="flex items-center gap-2 font-semibold text-foreground">
        <Wallet className="h-4 w-4 text-primary" /> Payout wallet
      </h2>
      <p className="text-sm text-muted-foreground">
        Optional. Link the QIE wallet prizes should be paid to and your deploys are checked against.
        Linking asks for one signature, which costs no gas and moves nothing.
      </p>
      {user.wallet ? (
        <div className="flex flex-wrap items-center gap-3">
          <span className="rounded-md bg-surface-2 px-3 py-1.5 font-mono text-xs text-foreground">
            <WalletText address={user.wallet.address} />
          </span>
          {address && address.toLowerCase() !== user.wallet.address && (
            <button
              onClick={link}
              disabled={busy}
              className="rounded-md border border-border px-3 py-1.5 text-xs text-foreground hover:bg-surface-2"
            >
              Link the connected wallet instead
            </button>
          )}
          <button
            onClick={async () => {
              await authAction("unlink-wallet").catch(() => {});
              await refresh();
            }}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs text-meta hover:text-foreground"
          >
            <Unlink className="h-3.5 w-3.5" /> Unlink
          </button>
        </div>
      ) : (
        <button
          onClick={link}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-60"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {isConnected ? "Link this wallet" : "Connect a wallet"}
        </button>
      )}
      {connect && <ConnectModal onClose={() => setConnect(false)} />}
    </section>
  );
}
