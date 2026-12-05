import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { useAccount } from "wagmi";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import {
  Github,
  Globe,
  GraduationCap,
  Loader2,
  MapPin,
  Pencil,
  Trash2,
  Unlink,
  Wallet,
} from "lucide-react";
import { ME_KEY, authAction, useMe, useRefreshMe } from "@/lib/users/client";
import type { SelfView } from "@/lib/users/model";
import { ensureGrant } from "@/lib/agent-access/grant";
import { ConnectModal } from "@/components/web3/ConnectModal";
import { WalletText } from "@/components/builder/BuilderName";
import { Avatar } from "@/components/hackathon-app/AppFrame";
import { Uploads } from "@/components/hackathon-app/Uploads";
import { Loading } from "@/components/shared/Loading";
import { hasDraft, useDraft } from "@/hooks/useDraft";

export const Route = createFileRoute("/hackathons/account")({
  head: () => ({ meta: [{ title: "Your account · DevStation Hackathons" }] }),
  // ?edit=1 opens the profile editor (the public profile's "Edit profile").
  validateSearch: (s: Record<string, unknown>): { edit?: boolean } =>
    s.edit === 1 || s.edit === "1" || s.edit === true ? { edit: true } : {},
  component: AccountPage,
});

const input =
  "w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-meta focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary";

function AccountPage() {
  const me = useMe();
  const navigate = useNavigate();
  const user = me.data?.user;
  const { edit } = Route.useSearch();
  useEffect(() => {
    if (me.data && !user)
      navigate({ to: "/hackathons/signin", search: { next: "/hackathons/account" } });
  }, [me.data, user, navigate]);
  if (!user) return <Loading label="Loading your account" className="py-16" />;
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
      <ProfileSection user={user} startEditing={!!edit} />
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

/** The profile as others see it, with an Edit button; the form only opens on
 *  request, so the page reads as an account page, not a blank form. */
function ProfileSection({ user, startEditing }: { user: SelfView; startEditing: boolean }) {
  const [editing, setEditing] = useState(startEditing);
  // Back to an edit left unsaved (the draft is read after mount, as the
  // server render has no storage).
  useEffect(() => {
    if (hasDraft(profileDraftKey(user.id))) setEditing(true);
  }, [user.id]);
  if (editing) return <ProfileForm user={user} onDone={() => setEditing(false)} />;
  const p = user.profile;
  const empty =
    !p.headline && !p.location && !p.github && !p.website && !p.bio && p.skills.length === 0;
  return (
    <section
      aria-labelledby="profile-heading"
      className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm"
    >
      <div className="h-20 bg-gradient-to-r from-primary/80 via-primary/50 to-primary/20" />
      <div className="px-5 pb-5">
        <div className="-mt-10 flex flex-wrap items-end justify-between gap-3">
          <Avatar name={user.name} className="h-20 w-20 text-2xl ring-4 ring-surface" />
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 py-1.5 text-sm font-medium text-foreground hover:bg-surface-2"
          >
            <Pencil className="h-3.5 w-3.5" /> Edit profile
          </button>
        </div>
        <h2 id="profile-heading" className="mt-3 text-xl font-semibold text-foreground">
          {user.name}
        </h2>
        {p.headline && <p className="mt-0.5 text-sm text-muted-foreground">{p.headline}</p>}
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-meta">
          {p.location && (
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-4 w-4" /> {p.location}
            </span>
          )}
          {p.student && (
            <span className="inline-flex items-center gap-1.5">
              <GraduationCap className="h-4 w-4" /> Student
            </span>
          )}
          {p.github && (
            <a
              href={`https://github.com/${p.github}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 hover:text-foreground"
            >
              <Github className="h-4 w-4" /> {p.github}
            </a>
          )}
          {p.website && (
            <a
              href={p.website}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 hover:text-foreground"
            >
              <Globe className="h-4 w-4" />{" "}
              {p.website.replace(/^https?:\/\//, "").replace(/\/$/, "")}
            </a>
          )}
        </div>
        {p.bio && (
          <div className="mt-5">
            <h3 className="text-xs font-medium uppercase tracking-wide text-meta">About</h3>
            <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-foreground">
              {p.bio}
            </p>
          </div>
        )}
        {p.skills.length > 0 && (
          <div className="mt-5">
            <h3 className="text-xs font-medium uppercase tracking-wide text-meta">Skills</h3>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {p.skills.map((s) => (
                <span
                  key={s}
                  className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs text-foreground"
                >
                  {s}
                </span>
              ))}
            </div>
          </div>
        )}
        {empty && (
          <p className="mt-4 text-sm text-muted-foreground">
            Your profile is empty. Add a headline, skills and a short bio so teams and organisers
            know who you are.
          </p>
        )}
      </div>
    </section>
  );
}

const profileDraftKey = (userId: string) => `hackathon-profile:${userId}`;

function ProfileForm({ user, onDone }: { user: SelfView; onDone: () => void }) {
  const refresh = useRefreshMe();
  // Kept as a draft so leaving or reloading the page does not lose it.
  const [form, setForm, clearDraft] = useDraft(profileDraftKey(user.id), {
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
      clearDraft();
      await refresh();
      toast.success("Profile saved");
      onDone();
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
      <h2 className="font-semibold text-foreground">Edit profile</h2>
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
      <button
        type="button"
        onClick={() => {
          clearDraft();
          onDone();
        }}
        disabled={busy}
        className="ml-2 rounded-full px-4 py-2 text-sm font-medium text-muted-foreground hover:bg-surface-2 hover:text-foreground"
      >
        Cancel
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

  // A failed unlink is said out loud: the page would otherwise refresh and
  // still show the wallet, with no hint that prizes are still paid to it.
  const unlink = async () => {
    setBusy(true);
    try {
      await authAction("unlink-wallet");
      await refresh();
      toast.success("Wallet unlinked");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not unlink the wallet");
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
            onClick={unlink}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs text-meta hover:text-foreground disabled:opacity-60"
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
