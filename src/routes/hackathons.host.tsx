import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckCircle2, Clock, Loader2, Megaphone, Plus, ShieldCheck, XCircle } from "lucide-react";
import { useMe } from "@/lib/users/client";
import type { HostRequest } from "@/lib/hackathons/hosting";
import { cn } from "@/lib/utils";
import { useDraft } from "@/hooks/useDraft";
import { Loading } from "@/components/shared/Loading";

export const Route = createFileRoute("/hackathons/host")({
  head: () => ({ meta: [{ title: "Host a hackathon · DevStation Hackathons" }] }),
  component: HostPage,
});

interface HostState {
  canCreate: boolean;
  isAdmin: boolean;
  request: HostRequest | null;
  requests?: HostRequest[];
}

const KEY = ["hackathon-hosting"];

function useHosting(enabled: boolean) {
  return useQuery({
    queryKey: KEY,
    enabled,
    queryFn: async (): Promise<HostState> => {
      const res = await fetch("/api/hackathon-hosts", { credentials: "same-origin" });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.message ?? "Could not load that.");
      return body;
    },
  });
}

async function hostAction(body: Record<string, unknown>) {
  const res = await fetch("/api/hackathon-hosts", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message ?? "Could not save that.");
  return data;
}

const input =
  "w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-meta focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary";

function HostPage() {
  const me = useMe();
  const user = me.data?.user;
  const hosting = useHosting(!!user);

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <div className="flex items-start gap-4">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
          <Megaphone className="h-5 w-5" />
        </span>
        <div>
          <h1 className="text-2xl font-bold text-foreground">Host a hackathon</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Run a hackathon or bounty for builders on QIE: registration, teams, submissions with
            on-chain proof of deployment, judging, and prizes paid and verified on chain.
          </p>
        </div>
      </div>

      <div className="mt-8">
        {me.isLoading || (user && hosting.isLoading) ? (
          <Loading />
        ) : !user ? (
          <div className="rounded-2xl border border-border bg-surface shadow-sm p-6">
            <p className="text-sm text-foreground">
              Sign in to apply. Hosting is reviewed by DevStation so that every prize pool listed
              here is real.
            </p>
            <Link
              to="/hackathons/signin"
              search={{ next: "/hackathons/host" }}
              className="mt-4 inline-flex rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary-hover"
            >
              Sign in
            </Link>
          </div>
        ) : hosting.isError ? (
          <p className="text-sm text-danger">{(hosting.error as Error).message}</p>
        ) : hosting.data?.canCreate ? (
          <div className="rounded-xl border border-success/40 bg-success/5 p-6">
            <p className="flex items-center gap-2 font-semibold text-foreground">
              <ShieldCheck className="h-5 w-5 text-success" /> You can host hackathons on DevStation
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Create the event, set prizes and judges, and publish it when it's ready.
            </p>
            <Link
              to="/hackathons/new"
              className="mt-4 inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary-hover"
            >
              <Plus className="h-4 w-4" /> Create a hackathon
            </Link>
          </div>
        ) : hosting.data?.request?.status === "pending" ? (
          <Status request={hosting.data.request} />
        ) : (
          <>
            {hosting.data?.request?.status === "declined" && (
              <div className="mb-6">
                <Status request={hosting.data.request} />
              </div>
            )}
            <ApplyForm defaultEmail={user.email} />
          </>
        )}
      </div>

      {hosting.data?.isAdmin && <Review requests={hosting.data.requests ?? []} />}
    </div>
  );
}

function Status({ request }: { request: HostRequest }) {
  const pending = request.status === "pending";
  return (
    <div
      className={cn(
        "rounded-xl border p-6",
        pending ? "border-warning/40 bg-warning/5" : "border-border bg-surface",
      )}
    >
      <p className="flex items-center gap-2 font-semibold text-foreground">
        {pending ? (
          <Clock className="h-5 w-5 text-warning" />
        ) : (
          <XCircle className="h-5 w-5 text-meta" />
        )}
        {pending ? "Your application is being reviewed" : "Your last application was not approved"}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        {request.application.eventName} for {request.application.organisation}, sent{" "}
        {new Date(request.createdAt).toLocaleDateString()}.{" "}
        {pending
          ? "We'll email you when it's decided."
          : request.note
            ? `Note from DevStation: ${request.note}`
            : "You can apply again below."}
      </p>
    </div>
  );
}

function ApplyForm({ defaultEmail }: { defaultEmail: string }) {
  const qc = useQueryClient();
  // Kept as a draft so leaving or reloading the page does not lose it.
  const [form, setForm, clearDraft] = useDraft("hackathon-host-application", {
    organisation: "",
    website: "",
    role: "",
    eventName: "",
    kind: "hackathon",
    startsOn: "",
    endsOn: "",
    prizePool: "",
    description: "",
    contactEmail: defaultEmail,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await hostAction({ action: "apply", application: form });
      clearDraft();
      toast.success("Application sent");
      await qc.invalidateQueries({ queryKey: KEY });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send that.");
    } finally {
      setBusy(false);
    }
  };

  const field = (
    k: keyof typeof form,
    label: string,
    props: Record<string, unknown> = {},
    hint?: string,
  ) => (
    <div>
      <label htmlFor={`h-${k}`} className="mb-1 block text-xs font-medium text-foreground">
        {label}
      </label>
      <input
        id={`h-${k}`}
        className={input}
        value={form[k]}
        onChange={(e) => set(k)(e.target.value)}
        {...props}
      />
      {hint && <p className="mt-1 text-[11px] text-meta">{hint}</p>}
    </div>
  );

  return (
    <form
      onSubmit={submit}
      className="space-y-5 rounded-2xl border border-border bg-surface shadow-sm p-6"
    >
      <div>
        <h2 className="font-semibold text-foreground">Apply to host</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Tell us about the event. Once approved you create it yourself and run it end to end.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {field("organisation", "Organisation or community", { required: true })}
        {field("website", "Website", { placeholder: "https://" })}
        {field("role", "Your role", { placeholder: "Founder, DevRel, community lead…" })}
        {field("contactEmail", "Contact email", { type: "email" })}
        {field("eventName", "Hackathon name", { required: true })}
        <div>
          <label htmlFor="h-kind" className="mb-1 block text-xs font-medium text-foreground">
            Type
          </label>
          <select
            id="h-kind"
            className={input}
            value={form.kind}
            onChange={(e) => set("kind")(e.target.value)}
          >
            <option value="hackathon">Hackathon</option>
            <option value="bounty">Bounty</option>
          </select>
        </div>
        {field("startsOn", "Starts", { type: "date" })}
        {field("endsOn", "Submission deadline", { type: "date" })}
        <div className="sm:col-span-2">
          {field(
            "prizePool",
            "Prize pool",
            { required: true, placeholder: "e.g. 5,000 USDT, or 20,000 QIE across 3 prizes" },
            "Prizes are paid by you, the host, and recorded on chain when paid.",
          )}
        </div>
      </div>
      <div>
        <label htmlFor="h-description" className="mb-1 block text-xs font-medium text-foreground">
          What is it about?
        </label>
        <textarea
          id="h-description"
          rows={5}
          className={input}
          value={form.description}
          onChange={(e) => set("description")(e.target.value)}
          placeholder="Theme, tracks, who it's for, how it will be judged."
          required
        />
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="inline-flex items-center gap-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-60"
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" />} Send application
      </button>
    </form>
  );
}

function Review({ requests }: { requests: HostRequest[] }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const decide = async (id: string, approve: boolean) => {
    const note = approve ? "" : (window.prompt("Reason to give the applicant (optional)") ?? "");
    setBusy(id);
    try {
      await hostAction({ action: "decide", id, approve, note });
      toast.success(approve ? "Approved: they can now host" : "Declined");
      await qc.invalidateQueries({ queryKey: KEY });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save that.");
    } finally {
      setBusy(null);
    }
  };
  const pending = requests.filter((r) => r.status === "pending");
  const done = requests.filter((r) => r.status !== "pending");
  return (
    <section className="mt-12">
      <h2 className="text-lg font-semibold text-foreground">
        Applications to host <span className="text-sm font-normal text-meta">(admins only)</span>
      </h2>
      {requests.length === 0 ? (
        <p className="mt-2 text-sm text-meta">No applications yet.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {[...pending, ...done].map((r) => (
            <li key={r.id} className="rounded-2xl border border-border bg-surface shadow-sm p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-foreground">
                    {r.application.eventName}{" "}
                    <span className="font-normal text-muted-foreground">
                      · {r.application.organisation}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-meta">
                    {r.name} · {r.application.contactEmail || r.email}
                    {r.application.role ? ` · ${r.application.role}` : ""} ·{" "}
                    {new Date(r.createdAt).toLocaleDateString()}
                  </div>
                </div>
                <StatusChip status={r.status} />
              </div>
              <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-meta">Prize pool</dt>
                  <dd className="text-foreground">{r.application.prizePool}</dd>
                </div>
                <div>
                  <dt className="text-xs text-meta">Dates</dt>
                  <dd className="text-foreground">
                    {r.application.startsOn || r.application.endsOn
                      ? `${r.application.startsOn || "Not set"} to ${r.application.endsOn || "Not set"}`
                      : "Not set"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-meta">Website</dt>
                  <dd className="truncate text-foreground">
                    {r.application.website ? (
                      <a
                        href={r.application.website}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-primary hover:underline"
                      >
                        {r.application.website.replace(/^https?:\/\//, "")}
                      </a>
                    ) : (
                      "—"
                    )}
                  </dd>
                </div>
              </dl>
              <p className="mt-3 whitespace-pre-line text-sm text-muted-foreground">
                {r.application.description}
              </p>
              {r.status === "pending" && (
                <div className="mt-4 flex gap-2">
                  <button
                    onClick={() => decide(r.id, true)}
                    disabled={busy === r.id}
                    className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground hover:bg-primary-hover disabled:opacity-60"
                  >
                    <CheckCircle2 className="h-4 w-4" /> Approve
                  </button>
                  <button
                    onClick={() => decide(r.id, false)}
                    disabled={busy === r.id}
                    className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground hover:bg-surface-2 disabled:opacity-60"
                  >
                    Decline
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function StatusChip({ status }: { status: HostRequest["status"] }) {
  const s = {
    pending: "bg-warning/10 text-warning",
    approved: "bg-success/10 text-success",
    declined: "bg-surface-2 text-meta",
  }[status];
  return (
    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium capitalize", s)}>
      {status}
    </span>
  );
}
