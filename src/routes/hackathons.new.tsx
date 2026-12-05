import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { Plus, Save, X } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Field, buttonCls, ghostCls, inputCls } from "@/components/hackathons/bits";
import { localZone, utc } from "@/lib/hackathons/format";
import {
  hackathonAction,
  useHackathon,
  useHackathons,
  useRefreshHackathon,
} from "@/lib/hackathons/client";
import {
  CURRENCIES,
  DEFAULT_MAX_ENTRIES,
  checkEventForm,
  type Currency,
  type EventKind,
} from "@/lib/hackathons/model";
import { cn } from "@/lib/utils";
import { fieldSetter, hasDraft, useDraft } from "@/hooks/useDraft";
import { useMountedRef } from "@/hooks/useMountedRef";
import { Loading } from "@/components/shared/Loading";

// Create a hackathon or bounty, or edit one (?edit=<id>). Organisers only:
// the server refuses anyone else, and this page says so first.

const search = z.object({ edit: z.string().max(80).optional() });

export const Route = createFileRoute("/hackathons/new")({
  head: () => ({ meta: [{ title: "New event: DevStation" }] }),
  validateSearch: search,
  component: NewEventPage,
});

// Times are typed in the organiser's own time zone (datetime-local) and
// stored as epoch ms, which is UTC; each field shows the UTC moment it means.
const toLocal = (ms: number) => {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocal = (s: string) => (s ? new Date(s).getTime() : NaN);
const asUtc = (s: string) => {
  const ms = fromLocal(s);
  return Number.isFinite(ms) ? `= ${utc(ms)}` : undefined;
};
const wallets = (raw: string) =>
  raw
    .split(/[\s,]+/)
    .map((w) => w.trim())
    .filter(Boolean);

interface FormState {
  kind: EventKind;
  title: string;
  tagline: string;
  host: string;
  hostUrl: string;
  description: string;
  rules: string;
  criteria: string;
  startsAt: string;
  deadline: string;
  /** Empty: registration closes at the deadline. */
  registrationEndsAt: string;
  resultsBy: string;
  testnet: boolean;
  mainnet: boolean;
  tracks: Array<{ id: string; name: string; description: string }>;
  prizes: Array<{
    id?: string;
    label: string;
    amount: string;
    currency: Currency;
    chainId: 1983 | 1990;
    track: string;
  }>;
  organisers: string;
  judges: string;
  published: boolean;
  maxEntries: string;
  multipleWinners: boolean;
  requireContract: boolean;
}

const blank = (): FormState => {
  const now = Date.now();
  return {
    kind: "hackathon",
    title: "",
    tagline: "",
    host: "QIE",
    hostUrl: "",
    description: "",
    rules: "",
    criteria: "",
    startsAt: toLocal(now),
    deadline: toLocal(now + 14 * 86_400_000),
    registrationEndsAt: "",
    resultsBy: "",
    testnet: true,
    mainnet: true,
    tracks: [],
    prizes: [{ label: "1st place", amount: "", currency: "QUSDC", chainId: 1990, track: "" }],
    organisers: "",
    judges: "",
    published: false,
    maxEntries: String(DEFAULT_MAX_ENTRIES),
    multipleWinners: false,
    requireContract: true,
  };
};

function NewEventPage() {
  const { edit } = Route.useSearch();
  const list = useHackathons();
  const existing = useHackathon(edit ?? "");
  const navigate = useNavigate();
  const refresh = useRefreshHackathon();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mounted = useMountedRef();
  const loaded = edit ? existing.data?.event : null;
  // The form as the server has it, when editing: a draft that matches it is
  // not worth keeping.
  const serverForm = useRef<FormState | null>(null);
  const [initialDraft] = useState(() => ({
    form: blank(),
    // One retry key per form: a create that timed out and is sent again lands
    // on the same event instead of making a second one. Kept in the draft, so
    // a reload and a second try still use the same key.
    createKey: Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join(""),
  }));
  // The form is kept as a draft so leaving or reloading the page keeps it.
  const draftKey = edit ? `hackathon-event:${edit}` : "hackathon-event:new";
  const [draft, setDraft, clearDraft] = useDraft(draftKey, initialDraft, {
    toStored: (d) =>
      serverForm.current && JSON.stringify(d.form) === JSON.stringify(serverForm.current)
        ? initialDraft
        : d,
  });
  const { form, createKey } = draft;
  const setForm = fieldSetter(setDraft, "form");
  // Fill the form once per event: a background refetch must not wipe edits
  // the organiser is in the middle of, and neither may this wipe a draft.
  const filledFor = useRef<string | null>(null);

  useEffect(() => {
    if (!loaded || filledFor.current === loaded.id) return;
    filledFor.current = loaded.id;
    const fromServer: FormState = {
      kind: loaded.kind,
      title: loaded.title,
      tagline: loaded.tagline,
      host: loaded.host,
      hostUrl: loaded.hostUrl ?? "",
      description: loaded.description,
      rules: loaded.rules,
      criteria: loaded.criteria,
      startsAt: toLocal(loaded.startsAt),
      deadline: toLocal(loaded.deadline),
      registrationEndsAt: loaded.registrationEndsAt ? toLocal(loaded.registrationEndsAt) : "",
      resultsBy: loaded.resultsBy ? toLocal(loaded.resultsBy) : "",
      testnet: loaded.chains.includes(1983),
      mainnet: loaded.chains.includes(1990),
      tracks: loaded.tracks,
      prizes: loaded.prizes.map((p) => ({
        id: p.id,
        label: p.label,
        amount: String(p.amount),
        currency: p.currency,
        chainId: (p.chainId ?? 1990) as 1983 | 1990,
        track: p.track ?? "",
      })),
      organisers: loaded.organisers.join("\n"),
      judges: loaded.judges.join("\n"),
      published: loaded.published,
      maxEntries: String(loaded.maxEntries ?? DEFAULT_MAX_ENTRIES),
      multipleWinners: !!loaded.multipleWinners,
      requireContract: loaded.requireContract !== false,
    };
    serverForm.current = fromServer;
    if (!hasDraft(draftKey)) setDraft((d) => ({ ...d, form: fromServer }));
  }, [loaded, draftKey, setDraft]);

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const allowed = edit ? loaded?.role === "organiser" : list.data?.canCreate;

  const save = async () => {
    setError(null);
    const regEnds = form.registrationEndsAt ? fromLocal(form.registrationEndsAt) : undefined;
    if (regEnds !== undefined) {
      // The server checks these too; saying so here saves a round trip.
      if (!Number.isFinite(regEnds)) return setError("Registration closes: enter a date and time.");
      if (regEnds <= (loaded?.createdAt ?? Date.now()))
        return setError(
          loaded
            ? "Registration closes: pick a time after the event was created."
            : "Registration closes: pick a time in the future.",
        );
      if (regEnds > fromLocal(form.deadline))
        return setError("Registration closes: pick a time on or before the submission deadline.");
    }
    const chains = [...(form.testnet ? [1983] : []), ...(form.mainnet ? [1990] : [])];
    // Organisers and judges go as typed (emails welcome): the server turns
    // them into accounts.
    const parsed = checkEventForm({
      kind: form.kind,
      title: form.title,
      tagline: form.tagline,
      host: form.host,
      hostUrl: form.hostUrl,
      description: form.description,
      rules: form.rules,
      criteria: form.criteria,
      startsAt: fromLocal(form.startsAt),
      deadline: fromLocal(form.deadline),
      registrationEndsAt: regEnds,
      resultsBy: form.resultsBy ? fromLocal(form.resultsBy) : undefined,
      chains,
      tracks: form.tracks,
      prizes: form.prizes
        .filter((p) => p.label.trim() || p.amount)
        .map((p) => ({
          ...(p.id ? { id: p.id } : {}),
          label: p.label,
          // Sent as typed: the server keeps it exact, never rounded.
          amount: p.amount.trim(),
          currency: p.currency,
          chainId: p.currency === "USDT" ? undefined : p.chainId,
          track: p.track || undefined,
        })),
      organisers: wallets(form.organisers),
      judges: wallets(form.judges),
      published: form.published,
      maxEntries: Number(form.maxEntries) || DEFAULT_MAX_ENTRIES,
      multipleWinners: form.kind === "bounty" && form.multipleWinners,
      requireContract: form.requireContract,
    });
    if (!parsed.ok) return setError(parsed.error);
    setBusy(true);
    try {
      const saved = await hackathonAction(
        edit
          ? { action: "update", id: edit, event: parsed.data }
          : { action: "create", event: parsed.data, key: createKey },
      );
      clearDraft();
      toast.success(edit ? "Saved" : "Event created");
      refresh(saved.id);
      // Not if the organiser has gone elsewhere while it saved.
      if (mounted.current) void navigate({ to: "/hackathons/$id", params: { id: saved.id } });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (edit ? existing.isLoading : list.isLoading) return <Loading className="py-16" />;
  if (!allowed)
    return (
      <div className="p-8 font-mono text-xs text-muted-foreground">
        Only hackathon organisers can {edit ? "edit this event" : "create events"}. If you organise
        for QIE or a partner, ask DevStation to add your wallet, then connect it and sign once.{" "}
        <Link to="/hackathons" className="text-primary hover:underline">
          Back to hackathons
        </Link>
      </div>
    );

  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "Hackathons", edit ? "Edit" : "New"]}
        title={edit ? `Edit ${loaded?.title ?? "event"}` : "New hackathon or bounty"}
      />
      <div className="max-w-3xl space-y-5 px-5 py-4 sm:px-8 sm:py-6 lg:px-12">
        <div className="flex gap-2">
          {(["hackathon", "bounty"] as const).map((k) => (
            <button
              key={k}
              onClick={() => set("kind", k)}
              className={cn(ghostCls, form.kind === k && "border-primary text-primary")}
            >
              {k === "hackathon" ? "Hackathon" : "Bounty"}
            </button>
          ))}
        </div>
        <Field label="Title">
          <input
            className={inputCls}
            value={form.title}
            onChange={(v) => set("title", v.target.value)}
            maxLength={120}
          />
        </Field>
        <Field label="One line">
          <input
            className={inputCls}
            value={form.tagline}
            onChange={(v) => set("tagline", v.target.value)}
            maxLength={200}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Host">
            <input
              className={inputCls}
              value={form.host}
              onChange={(v) => set("host", v.target.value)}
              maxLength={80}
            />
          </Field>
          <Field label="Host link (optional)">
            <input
              className={inputCls}
              value={form.hostUrl}
              onChange={(v) => set("hostUrl", v.target.value)}
              placeholder="https://…"
            />
          </Field>
        </div>
        <p className="font-mono text-[10.5px] text-meta">
          Times are in your time zone, {localZone()}. Builders see them in theirs.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Submissions open" hint={asUtc(form.startsAt)}>
            <input
              type="datetime-local"
              className={inputCls}
              value={form.startsAt}
              onChange={(v) => set("startsAt", v.target.value)}
            />
          </Field>
          <Field label="Deadline" hint={asUtc(form.deadline)}>
            <input
              type="datetime-local"
              className={inputCls}
              value={form.deadline}
              onChange={(v) => set("deadline", v.target.value)}
            />
          </Field>
          <Field
            label="Registration closes (optional)"
            group
            hint={
              form.registrationEndsAt
                ? `${asUtc(form.registrationEndsAt) ?? ""}. People who register by then can submit until the deadline; nobody new can register or join a team after it.`
                : "Empty: the same as the submission deadline. Signed-in people still have to register by then to submit."
            }
          >
            <div className="flex gap-2">
              <input
                type="datetime-local"
                aria-label="Registration closes"
                className={inputCls}
                value={form.registrationEndsAt}
                max={form.deadline || undefined}
                onChange={(v) => set("registrationEndsAt", v.target.value)}
              />
              {form.registrationEndsAt && (
                <button
                  type="button"
                  onClick={() => set("registrationEndsAt", "")}
                  className={cn(ghostCls, "shrink-0 px-3")}
                  title="Close registration at the deadline instead"
                >
                  <X className="h-3.5 w-3.5" /> Clear
                </button>
              )}
            </div>
          </Field>
          <Field label="Results by (optional)" hint={asUtc(form.resultsBy)}>
            <input
              type="datetime-local"
              className={inputCls}
              value={form.resultsBy}
              onChange={(v) => set("resultsBy", v.target.value)}
            />
          </Field>
        </div>
        <Field label="Networks entries may use" group>
          <div className="flex gap-4 font-mono text-xs text-foreground">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.testnet}
                onChange={(v) => set("testnet", v.target.checked)}
              />{" "}
              QIE Testnet
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={form.mainnet}
                onChange={(v) => set("mainnet", v.target.checked)}
              />{" "}
              QIE Mainnet
            </label>
          </div>
        </Field>
        <Field label="About">
          <textarea
            className={`${inputCls} min-h-[120px]`}
            value={form.description}
            onChange={(v) => set("description", v.target.value)}
          />
        </Field>
        {form.kind === "bounty" && (
          <Field label="Acceptance criteria">
            <textarea
              className={`${inputCls} min-h-[90px]`}
              value={form.criteria}
              onChange={(v) => set("criteria", v.target.value)}
            />
          </Field>
        )}
        <Field label="Rules">
          <textarea
            className={`${inputCls} min-h-[90px]`}
            value={form.rules}
            onChange={(v) => set("rules", v.target.value)}
          />
        </Field>

        <Field label="Tracks (optional)" group>
          <ul className="space-y-2">
            {form.tracks.map((t, i) => (
              <li key={i} className="flex flex-wrap gap-2">
                <input
                  className={cn(inputCls, "w-40")}
                  placeholder="id, e.g. defi"
                  value={t.id}
                  onChange={(v) =>
                    set(
                      "tracks",
                      form.tracks.map((x, j) =>
                        j === i ? { ...x, id: v.target.value.toLowerCase() } : x,
                      ),
                    )
                  }
                />
                <input
                  className={cn(inputCls, "w-48")}
                  placeholder="Name"
                  value={t.name}
                  onChange={(v) =>
                    set(
                      "tracks",
                      form.tracks.map((x, j) => (j === i ? { ...x, name: v.target.value } : x)),
                    )
                  }
                />
                <input
                  className={cn(inputCls, "min-w-[200px] flex-1")}
                  placeholder="What fits this track"
                  value={t.description}
                  onChange={(v) =>
                    set(
                      "tracks",
                      form.tracks.map((x, j) =>
                        j === i ? { ...x, description: v.target.value } : x,
                      ),
                    )
                  }
                />
                <button
                  onClick={() =>
                    set(
                      "tracks",
                      form.tracks.filter((_, j) => j !== i),
                    )
                  }
                  className="text-meta hover:text-danger"
                  aria-label="Remove track"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
          <button
            onClick={() => set("tracks", [...form.tracks, { id: "", name: "", description: "" }])}
            className={cn(ghostCls, "mt-2")}
          >
            <Plus className="h-3.5 w-3.5" /> Add track
          </button>
        </Field>

        <Field
          group
          label={form.kind === "bounty" ? "Reward" : "Prizes"}
          hint="USDT prizes are paid by QIE outside DevStation; QUSDC and QIE can be paid and recorded here."
        >
          <ul className="space-y-2">
            {form.prizes.map((p, i) => (
              <li key={i} className="flex flex-wrap gap-2">
                <input
                  className={cn(inputCls, "w-40")}
                  placeholder="1st place"
                  value={p.label}
                  onChange={(v) =>
                    set(
                      "prizes",
                      form.prizes.map((x, j) => (j === i ? { ...x, label: v.target.value } : x)),
                    )
                  }
                />
                <input
                  className={cn(inputCls, "w-32")}
                  placeholder="Amount"
                  inputMode="decimal"
                  value={p.amount}
                  onChange={(v) =>
                    set(
                      "prizes",
                      form.prizes.map((x, j) => (j === i ? { ...x, amount: v.target.value } : x)),
                    )
                  }
                />
                <select
                  className={cn(inputCls, "w-28")}
                  value={p.currency}
                  onChange={(v) =>
                    set(
                      "prizes",
                      form.prizes.map((x, j) =>
                        j === i ? { ...x, currency: v.target.value as Currency } : x,
                      ),
                    )
                  }
                >
                  {CURRENCIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                {p.currency !== "USDT" && (
                  <select
                    className={cn(inputCls, "w-32")}
                    aria-label="Paid on"
                    value={p.chainId}
                    onChange={(v) =>
                      set(
                        "prizes",
                        form.prizes.map((x, j) =>
                          j === i ? { ...x, chainId: Number(v.target.value) as 1983 | 1990 } : x,
                        ),
                      )
                    }
                  >
                    <option value={1990}>Mainnet</option>
                    <option value={1983}>Testnet</option>
                  </select>
                )}
                {form.tracks.length > 0 && (
                  <select
                    className={cn(inputCls, "w-40")}
                    value={p.track}
                    onChange={(v) =>
                      set(
                        "prizes",
                        form.prizes.map((x, j) => (j === i ? { ...x, track: v.target.value } : x)),
                      )
                    }
                  >
                    <option value="">Any track</option>
                    {form.tracks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name || t.id}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  onClick={() =>
                    set(
                      "prizes",
                      form.prizes.filter((_, j) => j !== i),
                    )
                  }
                  className="text-meta hover:text-danger"
                  aria-label="Remove prize"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
          <button
            onClick={() =>
              set("prizes", [
                ...form.prizes,
                { label: "", amount: "", currency: "QUSDC", chainId: 1990, track: "" },
              ])
            }
            className={cn(ghostCls, "mt-2")}
          >
            <Plus className="h-3.5 w-3.5" /> Add prize
          </button>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="More organisers (optional)"
            hint="Emails (or account ids, or linked wallets), one per line. They need a DevStation Hackathons account. They can edit, judge, award and pay."
          >
            <textarea
              className={`${inputCls} min-h-[70px]`}
              value={form.organisers}
              onChange={(v) => set("organisers", v.target.value)}
            />
          </Field>
          <Field
            label="Judges (optional)"
            hint="Emails (or account ids, or linked wallets), one per line. They need a DevStation Hackathons account. They see every entry and score it."
          >
            <textarea
              className={`${inputCls} min-h-[70px]`}
              value={form.judges}
              onChange={(v) => set("judges", v.target.value)}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Most entries" hint="Registration closes when this many have joined.">
            <input
              className={inputCls}
              inputMode="numeric"
              value={form.maxEntries}
              onChange={(v) => set("maxEntries", v.target.value.replace(/[^0-9]/g, ""))}
            />
          </Field>
          {form.kind === "bounty" && (
            <label className="flex items-center gap-2 self-end font-mono text-xs text-foreground">
              <input
                type="checkbox"
                checked={form.multipleWinners}
                onChange={(v) => set("multipleWinners", v.target.checked)}
              />
              Pay more than one accepted claim (otherwise the first valid claim wins)
            </label>
          )}
        </div>
        <label className="flex items-center gap-2 font-mono text-xs text-foreground">
          <input
            type="checkbox"
            checked={form.requireContract}
            onChange={(v) => set("requireContract", v.target.checked)}
          />
          Every entry needs a deployed contract address (off: an entry may leave it out if it links
          its live app or repository)
        </label>
        <label className="flex items-center gap-2 font-mono text-xs text-foreground">
          <input
            type="checkbox"
            checked={form.published}
            onChange={(v) => set("published", v.target.checked)}
          />
          Published: shown to everyone (leave off to keep it a draft only organisers see)
        </label>
        {error && <p className="font-mono text-xs text-danger">{error}</p>}
        <div className="flex gap-2">
          <button onClick={save} disabled={busy} className={buttonCls}>
            <Save className="h-3.5 w-3.5" /> {edit ? "Save" : "Create"}
          </button>
          <Link to="/hackathons" className={ghostCls}>
            Cancel
          </Link>
        </div>
      </div>
    </div>
  );
}
