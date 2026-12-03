import { Link, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { authAction, useMe, useRefreshMe } from "@/lib/users/client";
import { PASSWORD_MIN } from "@/lib/users/model";
import { hackathonHref } from "@/lib/site-hosts";

// Sign up, sign in, the emailed code, and password reset for DevStation
// Hackathons. Plain forms with labels; errors are the server's own words.

const input =
  "w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-foreground placeholder:text-meta focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15";
const primary =
  "inline-flex w-full items-center justify-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-60";

/** Where a form goes next when it is embedded (the Coding Agent's sign-in
 *  sheet on the console) instead of being a page of the hackathon site. With
 *  a flow, the forms move between steps by calling it rather than navigating
 *  to /hackathons/... routes, which belong to another host. */
export type AuthStep =
  | { to: "verify"; email: string }
  | { to: "forgot"; email?: string }
  | { to: "done" };
export type AuthFlow = (step: AuthStep) => void;

export function AuthCard({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-md px-4 py-12 sm:py-16">
      <div className="rounded-3xl border border-border bg-surface p-6 shadow-[0_8px_30px_-12px_rgba(11,11,14,0.15)] sm:p-8">
        <h1 className="text-xl font-bold text-foreground">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </div>
      {footer && <div className="mt-4 text-center text-sm text-muted-foreground">{footer}</div>}
    </div>
  );
}

function Label({ htmlFor, children }: { htmlFor: string; children: ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-xs font-medium text-foreground">
      {children}
    </label>
  );
}

function ErrorLine({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p
      role="alert"
      className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      {error}
    </p>
  );
}

/** The password just typed at sign-up or sign-in, kept in memory only (never
 *  stored or put in the address) so confirming the email does not ask for it
 *  again. After a reload the confirm form asks for it. */
let justTyped: { email: string; password: string } | null = null;
const remember = (email: string, password: string) => {
  justTyped = { email: email.trim().toLowerCase(), password };
};

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

export function SignUpForm({ next, flow }: { next?: string; flow?: AuthFlow }) {
  const navigate = useNavigate();
  const me = useMe();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accept, setAccept] = useState(false);
  const { busy, error, run } = useSubmit();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (!accept) throw new Error("Accept the terms to continue.");
      await authAction("register", { name, email, password, acceptTerms: accept });
      remember(email, password);
      if (flow) return flow({ to: "verify", email });
      navigate({ to: "/hackathons/verify", search: { email, next } });
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {me.data && !me.data.mailReady && (
        <ErrorLine error="Email isn't set up on this deployment yet, so new accounts can't be confirmed." />
      )}
      <div>
        <Label htmlFor="su-name">Full name</Label>
        <input
          id="su-name"
          className={input}
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
      </div>
      <div>
        <Label htmlFor="su-email">Email</Label>
        <input
          id="su-email"
          type="email"
          className={input}
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </div>
      <div>
        <Label htmlFor="su-password">Password</Label>
        <input
          id="su-password"
          type="password"
          className={input}
          autoComplete="new-password"
          minLength={PASSWORD_MIN}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          aria-describedby="su-password-hint"
        />
        <p id="su-password-hint" className="mt-1 text-xs text-meta">
          At least {PASSWORD_MIN} characters. A short phrase works well.
        </p>
      </div>
      <label className="flex items-start gap-2 text-sm text-muted-foreground">
        <input
          type="checkbox"
          checked={accept}
          onChange={(e) => setAccept(e.target.checked)}
          className="mt-0.5"
        />
        <span>
          I agree to the{" "}
          {flow ? (
            <a
              href={hackathonHref("/hackathons/terms")}
              target="_blank"
              rel="noreferrer"
              className="text-primary hover:underline"
            >
              terms and privacy notice
            </a>
          ) : (
            <Link to="/hackathons/terms" className="text-primary hover:underline">
              terms and privacy notice
            </Link>
          )}
          .
        </span>
      </label>
      <ErrorLine error={error} />
      <button type="submit" className={primary} disabled={busy}>
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} Create account
      </button>
    </form>
  );
}

export function SignInForm({ next, flow }: { next?: string; flow?: AuthFlow }) {
  const navigate = useNavigate();
  const refresh = useRefreshMe();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, run } = useSubmit();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const r = await authAction<{ needsVerification?: boolean }>("login", { email, password });
      if (r.needsVerification) {
        remember(email, password);
        if (flow) return flow({ to: "verify", email });
        navigate({ to: "/hackathons/verify", search: { email, next } });
        return;
      }
      await refresh();
      if (flow) return flow({ to: "done" });
      navigate({ to: next && next.startsWith("/hackathons") ? next : "/hackathons" });
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <Label htmlFor="si-email">Email</Label>
        <input
          id="si-email"
          type="email"
          className={input}
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </div>
      <div>
        <div className="flex items-center justify-between">
          <Label htmlFor="si-password">Password</Label>
          {flow ? (
            <button
              type="button"
              onClick={() => flow({ to: "forgot", email: email || undefined })}
              className="mb-1 text-xs text-primary hover:underline"
            >
              Forgot password?
            </button>
          ) : (
            <Link
              to="/hackathons/forgot"
              search={{ email: email || undefined }}
              className="mb-1 text-xs text-primary hover:underline"
            >
              Forgot password?
            </Link>
          )}
        </div>
        <input
          id="si-password"
          type="password"
          className={input}
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </div>
      <ErrorLine error={error} />
      <button type="submit" className={primary} disabled={busy}>
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} Sign in
      </button>
    </form>
  );
}

function CodeInput({
  value,
  onChange,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  id: string;
}) {
  return (
    <input
      id={id}
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="\d{6}"
      maxLength={6}
      className={`${input} text-center font-mono text-2xl tracking-[0.5em]`}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
      required
    />
  );
}

export function VerifyForm({
  email,
  next,
  flow,
}: {
  email: string;
  next?: string;
  flow?: AuthFlow;
}) {
  const navigate = useNavigate();
  const refresh = useRefreshMe();
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const known = justTyped?.email === email.trim().toLowerCase() ? justTyped.password : "";
  const [password, setPassword] = useState(known);
  const { busy, error, run } = useSubmit();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await authAction("verify", { email, code, password });
      justTyped = null;
      await refresh();
      if (flow) return flow({ to: "done" });
      navigate({ to: next && next.startsWith("/hackathons") ? next : "/hackathons/account" });
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <Label htmlFor="v-code">6-digit code</Label>
        <CodeInput id="v-code" value={code} onChange={setCode} />
      </div>
      {!known && (
        <div>
          <Label htmlFor="v-password">Password you chose at sign-up</Label>
          <input
            id="v-password"
            type="password"
            className={input}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
      )}
      <ErrorLine error={error} />
      <button type="submit" className={primary} disabled={busy || code.length !== 6}>
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} Confirm email
      </button>
      <button
        type="button"
        className="w-full text-center text-sm text-primary hover:underline"
        onClick={() =>
          void run(async () => {
            await authAction("resend", { email, purpose: "verify" });
            setSent(true);
          })
        }
      >
        {sent ? "A new code is on its way" : "Send a new code"}
      </button>
    </form>
  );
}

export function ResetForm({ initialEmail, flow }: { initialEmail?: string; flow?: AuthFlow }) {
  const navigate = useNavigate();
  const refresh = useRefreshMe();
  const [email, setEmail] = useState(initialEmail ?? "");
  const [stage, setStage] = useState<"ask" | "reset">("ask");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, run } = useSubmit();

  if (stage === "ask") {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await authAction("forgot", { email });
            setStage("reset");
          });
        }}
        className="space-y-4"
      >
        <div>
          <Label htmlFor="r-email">Email</Label>
          <input
            id="r-email"
            type="email"
            className={input}
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <ErrorLine error={error} />
        <button type="submit" className={primary} disabled={busy}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Email me a code
        </button>
      </form>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await authAction("reset", { email, code, password });
          await refresh();
          if (flow) return flow({ to: "done" });
          navigate({ to: "/hackathons/account" });
        });
      }}
      className="space-y-4"
    >
      <p className="text-sm text-muted-foreground">
        If <span className="font-medium text-foreground">{email}</span> has an account, a code is on
        its way.
      </p>
      <div>
        <Label htmlFor="r-code">6-digit code</Label>
        <CodeInput id="r-code" value={code} onChange={setCode} />
      </div>
      <div>
        <Label htmlFor="r-password">New password</Label>
        <input
          id="r-password"
          type="password"
          className={input}
          autoComplete="new-password"
          minLength={PASSWORD_MIN}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </div>
      <ErrorLine error={error} />
      <button type="submit" className={primary} disabled={busy || code.length !== 6}>
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} Set new password
      </button>
    </form>
  );
}

/** The one door in: the sign-in form, with "New here? Create an account"
 *  under it (and the way back from sign-up). */
export function AuthTabs({ mode, next }: { mode: "signin" | "signup"; next?: string }) {
  const signin = mode === "signin";
  return (
    <div className="mx-auto w-full max-w-md px-4 py-12 sm:py-16">
      <div className="rounded-3xl border border-border bg-surface p-6 shadow-[0_8px_30px_-12px_rgba(11,11,14,0.15)] sm:p-8">
        <h1 className="text-2xl font-medium tracking-tight text-foreground">
          {signin ? "Welcome back" : "Create your account"}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {signin
            ? "Sign in to register for hackathons, form a team and submit."
            : "One free account for every DevStation hackathon."}
        </p>
        <div className="mt-6">
          {signin ? <SignInForm next={next} /> : <SignUpForm next={next} />}
        </div>
        <p className="mt-6 border-t border-border pt-5 text-center text-sm text-muted-foreground">
          {signin ? "New here? " : "Already have an account? "}
          <Link
            to={signin ? "/hackathons/signup" : "/hackathons/signin"}
            search={{ next }}
            replace
            className="font-semibold text-primary hover:underline"
          >
            {signin ? "Create an account" : "Sign in"}
          </Link>
        </p>
      </div>
    </div>
  );
}
