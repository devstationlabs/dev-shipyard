import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { toast } from "sonner";
import { Send, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { useMe } from "@/lib/users/client";
import { Person } from "@/components/hackathon-app/Person";
import { Field, buttonCls, ghostCls, inputCls } from "@/components/hackathons/bits";
import { when } from "@/lib/hackathons/format";
import { hackathonAction, useHackathon, useRefreshHackathon } from "@/lib/hackathons/client";
import { submissionInputSchema, type EventView } from "@/lib/hackathons/model";
import { carrySearch } from "@/lib/hackathons/carry";
import { storage } from "@/lib/storage";

export const Route = createFileRoute("/hackathons/$id/submit")({
  head: () => ({ meta: [{ title: "Submit: DevStation" }] }),
  // A deploy screen's "Submit to a hackathon" fills the form in (carry.ts).
  validateSearch: carrySearch,
  component: SubmitPage,
});

function SubmitPage() {
  const { id } = Route.useParams();
  const q = useHackathon(id);
  if (q.isLoading) return <p className="p-8 font-mono text-xs text-meta">Loading…</p>;
  if (q.isError || !q.data)
    return <p className="p-8 font-mono text-xs text-danger">{(q.error as Error)?.message}</p>;
  return <SubmitForm event={q.data.event} />;
}

const parseWallets = (raw: string) =>
  raw
    .split(/[\s,]+/)
    .map((w) => w.trim())
    .filter(Boolean);

function SubmitForm({ event: e }: { event: EventView }) {
  const s = Route.useSearch();
  const navigate = useNavigate();
  const refresh = useRefreshHackathon();
  const { address } = useAccount();
  const me = useMe();
  const navigateTo = Route.useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mine = e.mine;
  const carriedChain = s.chainId === 1990 || s.chainId === 1983 ? s.chainId : null;
  // What the deploy screen carried replaces the saved entry's contract and
  // links (that is why the builder came here); the rest stays as saved.
  const [form, setForm] = useState({
    title: mine?.title ?? s.title ?? "",
    tagline: mine?.tagline ?? "",
    description: mine?.description ?? s.description ?? "",
    track: mine?.track ?? "",
    chainId: (s.contract && carriedChain
      ? carriedChain
      : (mine?.chainId ?? carriedChain ?? e.chains[0])) as 1983 | 1990,
    contract: s.contract ?? mine?.contract ?? "",
    appUrl: s.app ?? mine?.appUrl ?? "",
    repoUrl: s.repo ?? mine?.repoUrl ?? "",
    videoUrl: mine?.videoUrl ?? "",
    team: e.myTeam?.name ?? "",
    members: (e.myTeam?.invited ?? []).join("\n"),
  });
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  // Your deployments, to pick from instead of pasting an address.
  const [deployments, setDeployments] = useState<
    Array<{ address: string; name: string; chainId: number }>
  >([]);
  useEffect(() => {
    const mineOnly = storage
      .loadProjects()
      .filter((p) => !address || !p.deployer || p.deployer === address.toLowerCase())
      .filter((p) => p.chainId && (e.chains as number[]).includes(p.chainId))
      .slice(0, 30)
      .map((p) => ({ address: p.address, name: p.name, chainId: p.chainId! }));
    setDeployments(mineOnly);
  }, [address, e.chains]);

  const open = e.phase === "open";
  const onTeam = e.memberOf;

  const save = async () => {
    setError(null);
    if (!me.data?.user) {
      void navigateTo({ to: "/hackathons/signin", search: { next: `/hackathons/${e.id}/submit` } });
      return;
    }
    const parsed = submissionInputSchema.safeParse({
      ...form,
      chainId: Number(form.chainId),
      members: parseWallets(form.members),
    });
    if (!parsed.success) {
      const i = parsed.error.issues[0];
      return setError(`${i.path.join(".")}: ${i.message}`);
    }
    setBusy(true);
    try {
      await hackathonAction({ action: "submit", id: e.id, submission: parsed.data });
      toast.success(mine ? "Entry updated" : "Submitted");
      refresh(e.id);
      void navigate({ to: "/hackathons/$id", params: { id: e.id } });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirm("Withdraw your entry? You can submit again while submissions are open.")) return;
    setBusy(true);
    try {
      await hackathonAction({ action: "withdraw", id: e.id });
      toast.success("Entry withdrawn");
      refresh(e.id);
      void navigate({ to: "/hackathons/$id", params: { id: e.id } });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "Hackathons", e.title, "Submit"]}
        title={
          mine ? "Edit your entry" : e.kind === "bounty" ? "Submit a claim" : "Submit a project"
        }
        subtitle={`${e.title} · deadline ${when(e.deadline)}`}
      />
      <div className="max-w-2xl space-y-4 px-5 py-4 sm:px-8 sm:py-6 lg:px-12">
        {onTeam && (
          <p className="rounded border border-info/40 px-3 py-2 font-mono text-xs text-info">
            You are on <Person address={onTeam} />
            &apos;s team; they submit for the team. To enter on your own, leave that team on the
            event page first.
          </p>
        )}
        {!open && (
          <p className="rounded border border-warning/40 px-3 py-2 font-mono text-xs text-warning">
            Submissions are {e.phase === "upcoming" ? "not open yet" : "closed"} for this event.
          </p>
        )}
        <Field label="Project name">
          <input
            className={inputCls}
            value={form.title}
            onChange={(v) => set("title")(v.target.value)}
            maxLength={120}
          />
        </Field>
        <Field label="One line">
          <input
            className={inputCls}
            value={form.tagline}
            onChange={(v) => set("tagline")(v.target.value)}
            maxLength={200}
          />
        </Field>
        <Field label="What it does" hint="What you built, who it is for, and how it uses QIE.">
          <textarea
            className={`${inputCls} min-h-[120px]`}
            value={form.description}
            onChange={(v) => set("description")(v.target.value)}
            maxLength={5000}
          />
        </Field>
        {e.tracks.length > 0 && (
          <Field label="Track">
            <select
              className={inputCls}
              value={form.track}
              onChange={(v) => set("track")(v.target.value)}
            >
              <option value="">No track</option>
              {e.tracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-[140px_1fr]">
          <Field label="Network">
            <select
              className={inputCls}
              value={form.chainId}
              onChange={(v) =>
                setForm((f) => ({ ...f, chainId: Number(v.target.value) as 1983 | 1990 }))
              }
            >
              {e.chains.map((c) => (
                <option key={c} value={c}>
                  {c === 1990 ? "QIE Mainnet" : "QIE Testnet"}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Contract address"
            hint="The deployed contract judges will check: verified source and real use count."
          >
            <input
              className={inputCls}
              value={form.contract}
              onChange={(v) => set("contract")(v.target.value.trim())}
              placeholder="0x…"
              list="my-deployments"
            />
            <datalist id="my-deployments">
              {deployments
                .filter((d) => d.chainId === form.chainId)
                .map((d) => (
                  <option key={d.address} value={d.address}>
                    {d.name}
                  </option>
                ))}
            </datalist>
          </Field>
        </div>
        <Field label="Live app (optional)">
          <input
            className={inputCls}
            value={form.appUrl}
            onChange={(v) => set("appUrl")(v.target.value)}
            placeholder="https://…"
          />
        </Field>
        <Field label="Code repository (optional)">
          <input
            className={inputCls}
            value={form.repoUrl}
            onChange={(v) => set("repoUrl")(v.target.value)}
            placeholder="https://github.com/…"
          />
        </Field>
        <Field label="Demo video (optional)">
          <input
            className={inputCls}
            value={form.videoUrl}
            onChange={(v) => set("videoUrl")(v.target.value)}
            placeholder="https://…"
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Team name (optional)">
            <input
              className={inputCls}
              value={form.team}
              onChange={(v) => set("team")(v.target.value)}
              maxLength={80}
            />
          </Field>
          <Field
            label="Invite teammates (optional)"
            hint="Teammates' emails, one per line. Each joins by accepting on the event page while signed in; only those count as your team. Prizes are paid to your linked wallet."
          >
            <textarea
              className={`${inputCls} min-h-[38px]`}
              value={form.members}
              onChange={(v) => set("members")(v.target.value)}
            />
          </Field>
        </div>
        {e.myTeam && e.myTeam.invited.length > 0 && (
          <ul className="space-y-0.5 font-mono text-[10.5px] text-muted-foreground">
            {e.myTeam.invited.map((m) => (
              <li key={m}>
                <Person address={m} />:{" "}
                {e.myTeam!.accepted.includes(m) ? (
                  <span className="text-success">on your team</span>
                ) : (
                  <span className="text-meta">invited, not accepted yet</span>
                )}
              </li>
            ))}
          </ul>
        )}
        {error && <p className="font-mono text-xs text-danger">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button onClick={save} disabled={busy || !open || !!onTeam} className={buttonCls}>
            <Send className="h-3.5 w-3.5" />{" "}
            {me.data?.user ? (mine ? "Save changes" : "Submit") : "Sign in to submit"}
          </button>
          <Link to="/hackathons/$id" params={{ id: e.id }} className={ghostCls}>
            Cancel
          </Link>
          {mine && open && (
            <button onClick={remove} disabled={busy} className={`${ghostCls} text-danger`}>
              <Trash2 className="h-3.5 w-3.5" /> Withdraw
            </button>
          )}
        </div>
        <p className="font-mono text-[10px] text-meta">
          Signing in costs no gas. Your entry is visible to judges now and to everyone when
          submissions close.
        </p>
      </div>
    </div>
  );
}
