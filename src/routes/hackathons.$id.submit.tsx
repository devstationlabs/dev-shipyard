import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { toast } from "sonner";
import { Check, Loader2, Save, Send, Trash2 } from "lucide-react";
import { z } from "zod";
import { FolderGit2 } from "lucide-react";
import { PageIntro } from "@/components/hackathon-app/summit";
import { card } from "@/components/hackathon-app/summit-styles";
import { cn } from "@/lib/utils";
import { useMe } from "@/lib/users/client";
import { Person } from "@/components/hackathon-app/Person";
import { Field, buttonCls, ghostCls, inputCls } from "@/components/hackathons/bits";
import { relative, when } from "@/lib/hackathons/format";
import type { SubmissionDraft } from "@/lib/hackathons/submission-drafts";
import {
  hackathonAction,
  useHackathon,
  useMyProjects,
  useRefreshHackathon,
  useRefreshProjects,
  type ProjectView,
} from "@/lib/hackathons/client";
import { PROJECT_ID, checkSubmissionForm, type EventView } from "@/lib/hackathons/model";
import { carrySearch } from "@/lib/hackathons/carry";
import { storage } from "@/lib/storage";
import { Loading } from "@/components/shared/Loading";

export const Route = createFileRoute("/hackathons/$id/submit")({
  head: () => ({ meta: [{ title: "Submit: DevStation" }] }),
  // A deploy screen's "Submit to a hackathon" fills the form in (carry.ts).
  // "Submit to a hackathon" on a project page names the project.
  validateSearch: carrySearch.extend({
    project: z.string().regex(PROJECT_ID).optional().catch(undefined),
  }),
  component: SubmitPage,
});

function SubmitPage() {
  const { id } = Route.useParams();
  const q = useHackathon(id);
  if (q.isLoading) return <Loading label="Loading hackathon" className="py-16" />;
  if (q.isError || !q.data)
    return (
      <p className="mx-auto max-w-3xl px-4 py-14 text-sm text-danger">
        {(q.error as Error)?.message}
      </p>
    );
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
    projectId: mine?.projectId ?? "",
    feedback: mine?.feedback ?? "",
  });
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  // Saved progress (lib/hackathons/submission-drafts.ts): before there is an
  // entry, the form can be saved as a private draft and picked up later, on
  // any device. Saved on request and a few seconds after each change.
  const signedIn = !!me.data?.user;
  const draftsOn = signedIn && !mine && (e.phase === "open" || e.phase === "upcoming");
  const [draftAt, setDraftAt] = useState<number | null>(null);
  const [draftState, setDraftState] = useState<"idle" | "saving" | "error">("idle");
  const [draftLoaded, setDraftLoaded] = useState(false);
  const dirty = useRef(false);
  // The form as last saved (or loaded): autosave skips an unchanged form.
  const lastSaved = useRef(JSON.stringify(form));
  const formRef = useRef(form);
  formRef.current = form;
  useEffect(() => {
    if (!draftsOn || draftLoaded) return;
    let stop = false;
    void loadDraft(e.id)
      .then((saved) => {
        if (stop || !saved) return;
        // What a deploy screen carried here wins over the draft's contract and
        // links, as it does over a saved entry.
        const f = formRef.current;
        const merged = {
          ...f,
          ...saved.draft,
          chainId: s.contract && carriedChain ? f.chainId : (saved.draft.chainId ?? f.chainId),
          contract: s.contract ?? saved.draft.contract,
          appUrl: s.app ?? saved.draft.appUrl,
          repoUrl: s.repo ?? saved.draft.repoUrl,
        };
        lastSaved.current = JSON.stringify(merged);
        setForm(merged);
        setDraftAt(saved.savedAt);
      })
      .catch(() => undefined)
      .finally(() => !stop && setDraftLoaded(true));
    return () => {
      stop = true;
    };
    // Loaded once per event, when drafts apply.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftsOn, draftLoaded, e.id]);
  const saveDraft = async (quiet: boolean) => {
    if (!draftsOn) return;
    dirty.current = false;
    setDraftState("saving");
    try {
      const f = formRef.current;
      lastSaved.current = JSON.stringify(f);
      const savedAt = await postDraft({
        action: "save",
        id: e.id,
        draft: { ...f, chainId: Number(f.chainId) as 1983 | 1990 },
      });
      setDraftAt(savedAt);
      setDraftState("idle");
      if (!quiet) toast.success("Draft saved. Come back any time to finish it.");
    } catch (err) {
      dirty.current = true;
      setDraftState("error");
      if (!quiet) toast.error((err as Error).message);
    }
  };
  useEffect(() => {
    if (!draftsOn || !draftLoaded) return;
    if (JSON.stringify(form) === lastSaved.current) return;
    dirty.current = true;
    const t = setTimeout(() => {
      if (dirty.current) void saveDraft(true);
    }, 4000);
    return () => clearTimeout(t);
    // Autosave a few seconds after the last change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);
  // Leaving the page (or closing the tab) inside those few seconds would drop
  // the last edits: send the pending save straight away instead. keepalive
  // lets the request finish after the page is gone. No state is set here, as
  // the component may be unmounting.
  const flushDraft = () => {
    if (!draftsOn || !draftLoaded || !dirty.current) return;
    const f = formRef.current;
    const json = JSON.stringify(f);
    if (json === lastSaved.current) return;
    dirty.current = false;
    lastSaved.current = json;
    void postDraft(
      { action: "save", id: e.id, draft: { ...f, chainId: Number(f.chainId) as 1983 | 1990 } },
      { keepalive: true },
    ).catch(() => undefined);
  };
  const flushRef = useRef(flushDraft);
  flushRef.current = flushDraft;
  useEffect(() => {
    const flush = () => flushRef.current();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);
  const discard = async () => {
    if (!confirm("Discard your saved draft? The form will be cleared.")) return;
    try {
      await postDraft({ action: "discard", id: e.id });
      dirty.current = false;
      setDraftAt(null);
      setForm((f) => ({
        ...f,
        title: "",
        tagline: "",
        description: "",
        track: "",
        contract: "",
        appUrl: "",
        repoUrl: "",
        videoUrl: "",
        team: "",
        members: "",
        projectId: "",
        feedback: "",
      }));
      toast.success("Draft discarded");
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  // Start from one of your projects: its details fill the form.
  const refreshProjects = useRefreshProjects();
  const myProjects = useMyProjects(!!me.data?.user);
  const fromProject = (p: ProjectView) =>
    setForm((f) => ({
      ...f,
      projectId: p.id,
      title: p.title,
      tagline: p.tagline,
      description: p.description || f.description,
      appUrl: p.appUrl || f.appUrl,
      repoUrl: p.repoUrl || f.repoUrl,
      videoUrl: p.videoUrl || f.videoUrl,
      feedback: p.feedback || f.feedback,
      ...(p.chainId && (e.chains as number[]).includes(p.chainId) && p.contract
        ? { chainId: p.chainId as 1983 | 1990, contract: p.contract }
        : {}),
    }));
  const [applied, setApplied] = useState(false);
  useEffect(() => {
    if (applied || mine || !s.project) return;
    const p = myProjects.data?.projects.find((x) => x.id === s.project);
    if (p) {
      fromProject(p);
      setApplied(true);
    }
    // fromProject only reads the form's setter and the event's networks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied, mine, s.project, myProjects.data]);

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
  // Only registered people submit (model.ts): signed in is not enough.
  const unregistered = !!me.data?.user && !e.registered;

  const save = async () => {
    setError(null);
    if (!me.data?.user) {
      void navigateTo({ to: "/hackathons/signin", search: { next: `/hackathons/${e.id}/submit` } });
      return;
    }
    // Teammates go as typed (emails welcome): the server turns them into
    // accounts.
    const parsed = checkSubmissionForm({
      ...form,
      chainId: Number(form.chainId),
      members: parseWallets(form.members),
    });
    if (!parsed.ok) return setError(parsed.error);
    setBusy(true);
    try {
      await hackathonAction({ action: "submit", id: e.id, submission: parsed.data });
      toast.success(mine ? "Entry updated" : "Submitted");
      // The entry is saved now: its draft is no longer needed.
      dirty.current = false;
      if (draftsOn) void postDraft({ action: "discard", id: e.id }).catch(() => undefined);
      refresh(e.id);
      refreshProjects(parsed.data.projectId || undefined);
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
      <div className="mx-auto max-w-3xl px-4 pb-20 sm:px-6">
        <PageIntro
          eyebrow={e.title}
          title={
            mine ? "Edit your entry" : e.kind === "bounty" ? "Submit a claim" : "Submit a project"
          }
        >
          Deadline {when(e.deadline)}. You can edit your entry until then.
        </PageIntro>
        <div className={cn(card, "space-y-5 p-6 sm:p-8")}>
          {draftsOn && draftAt && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-info/30 bg-info/5 px-4 py-3 text-sm text-info">
              <span>
                You're continuing a saved draft (saved {relative(draftAt)}). It isn't submitted yet:
                only you can see it.
              </span>
              <button
                type="button"
                onClick={discard}
                className="text-xs font-medium underline hover:no-underline"
              >
                Discard draft
              </button>
            </div>
          )}
          {myProjects.data && myProjects.data.projects.length > 0 && (
            <div className="rounded-xl bg-surface-2/70 p-4">
              <label
                className="flex items-center gap-2 text-sm font-medium text-foreground"
                htmlFor="from-project"
              >
                <FolderGit2 className="h-4 w-4 text-primary" /> Start from one of your projects
              </label>
              <select
                id="from-project"
                className={cn(inputCls, "mt-2")}
                value={form.projectId}
                onChange={(v) => {
                  const p = myProjects.data!.projects.find((x) => x.id === v.target.value);
                  if (p) fromProject(p);
                  else setForm((f) => ({ ...f, projectId: "" }));
                }}
              >
                <option value="">Don't link a project</option>
                {myProjects.data.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                    {p.published ? "" : " (draft)"}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-xs text-muted-foreground">
                The entry is a copy of the project as it is now, linked from the project's page.
              </p>
            </div>
          )}
          {onTeam && (
            <p className="rounded-xl border border-info/30 bg-info/5 px-4 py-3 text-sm text-info">
              You are on <Person address={onTeam} />
              &apos;s team; they submit for the team. To enter on your own, leave that team on the
              event page first.
            </p>
          )}
          {unregistered && open && (
            <p className="rounded-xl border border-warning/30 bg-warning/5 px-4 py-3 text-sm text-warning">
              {e.registrationOpen ? (
                <>
                  Register for this hackathon first: only registered builders can submit.{" "}
                  <Link
                    to="/hackathons/$id"
                    params={{ id: e.id }}
                    className="font-medium underline"
                  >
                    Register on the event page
                  </Link>
                  , then come back.
                </>
              ) : (
                <>
                  Registration for this hackathon closed {when(e.registrationClosesAt)}, so you
                  can&apos;t submit. Only people who registered in time take part.
                </>
              )}
            </p>
          )}
          {!open && (
            <p className="rounded-xl border border-warning/30 bg-warning/5 px-4 py-3 text-sm text-warning">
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
          <Field label="Short description">
            <input
              className={inputCls}
              value={form.tagline}
              onChange={(v) => set("tagline")(v.target.value)}
              maxLength={200}
            />
          </Field>
          <Field
            label="Description"
            hint="What you built, who it is for, and how it uses QIE. Markdown works."
          >
            <textarea
              className={`${inputCls} min-h-[120px]`}
              value={form.description}
              onChange={(v) => set("description")(v.target.value)}
              maxLength={20000}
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
              label={
                e.requireContract === false ? "Contract address (optional)" : "Contract address"
              }
              hint={
                e.requireContract === false
                  ? "If you deployed one, judges check its verified source and real use. Without one, link your live app or repository."
                  : "The deployed contract judges will check: verified source and real use count."
              }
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
          <Field
            label="Feedback (optional)"
            hint="For the organisers: what worked and what didn't. Only they, the judges and your team see it."
          >
            <textarea
              className={`${inputCls} min-h-[90px]`}
              value={form.feedback}
              onChange={(v) => set("feedback")(v.target.value)}
              maxLength={3000}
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
            <ul className="space-y-1 text-xs text-muted-foreground">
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
          {error && <p className="text-sm text-danger">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button
              onClick={save}
              disabled={busy || !open || !!onTeam || unregistered}
              className={buttonCls}
            >
              <Send className="h-3.5 w-3.5" />{" "}
              {me.data?.user ? (mine ? "Save changes" : "Submit") : "Sign in to submit"}
            </button>
            {draftsOn && (
              <button
                type="button"
                onClick={() => void saveDraft(false)}
                disabled={busy || draftState === "saving"}
                className={ghostCls}
              >
                {draftState === "saving" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}{" "}
                Save draft
              </button>
            )}
            <Link to="/hackathons/$id" params={{ id: e.id }} className={ghostCls}>
              {draftsOn ? "Finish later" : "Cancel"}
            </Link>
            {mine && open && (
              <button onClick={remove} disabled={busy} className={`${ghostCls} text-danger`}>
                <Trash2 className="h-3.5 w-3.5" /> Withdraw
              </button>
            )}
          </div>
          {draftsOn && (
            <p className="flex items-center gap-1.5 text-xs text-meta" aria-live="polite">
              {draftState === "saving" ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" /> Saving draft…
                </>
              ) : draftState === "error" ? (
                <span className="text-danger">
                  The draft couldn't be saved. Check your connection and press Save draft.
                </span>
              ) : draftAt ? (
                <>
                  <Check className="h-3 w-3 text-success" /> Draft saved {relative(draftAt)}. Your
                  progress is kept as you type; come back any time to finish and submit.
                </>
              ) : (
                <>Your progress is saved as a draft as you type, so you can finish later.</>
              )}
            </p>
          )}
          <p className="text-xs text-meta">
            Your entry is visible to judges now, and to everyone once the organisers make the builds
            public.
          </p>
        </div>
      </div>
    </div>
  );
}

async function loadDraft(id: string): Promise<{ draft: SubmissionDraft; savedAt: number } | null> {
  const res = await fetch(`/api/submission-drafts?id=${encodeURIComponent(id)}`, {
    credentials: "same-origin",
  });
  const body = (await res.json().catch(() => null)) as {
    draft?: SubmissionDraft | null;
    savedAt?: number | null;
    message?: string;
  } | null;
  if (!res.ok) throw new Error(body?.message ?? "Could not load your draft.");
  return body?.draft && body.savedAt ? { draft: body.draft, savedAt: body.savedAt } : null;
}

async function postDraft(
  body: { action: "save"; id: string; draft: SubmissionDraft } | { action: "discard"; id: string },
  opts?: { keepalive?: boolean },
): Promise<number | null> {
  const json = JSON.stringify(body);
  const res = await fetch("/api/submission-drafts", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: json,
    // Browsers refuse keepalive bodies over 64 KB; a bigger one is sent as a
    // normal request (it still completes when leaving within the app).
    keepalive: !!opts?.keepalive && json.length < 60_000,
  });
  const out = (await res.json().catch(() => null)) as {
    savedAt?: number | null;
    message?: string;
  } | null;
  if (!res.ok) throw new Error(out?.message ?? "Could not save your draft.");
  return out?.savedAt ?? null;
}
