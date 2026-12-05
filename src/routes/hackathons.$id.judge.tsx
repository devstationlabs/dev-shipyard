import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useAccount, useConfig } from "wagmi";
import { getPublicClient, sendTransaction, switchChain, writeContract } from "wagmi/actions";
import { erc20Abi, parseEther, parseUnits, type Hex } from "viem";
import { toast } from "sonner";
import {
  Check,
  CircleHelp,
  Coins,
  LogIn,
  Megaphone,
  Plus,
  Save,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Person } from "@/components/hackathon-app/Person";
import {
  Field,
  OutLink,
  Section,
  buttonCls,
  ghostCls,
  inputCls,
} from "@/components/hackathons/bits";
import { money } from "@/lib/hackathons/format";
import { fieldSetter, useDraft } from "@/hooks/useDraft";
import {
  hackathonAction,
  useEntryProof,
  useHackathon,
  useRefreshHackathon,
} from "@/lib/hackathons/client";
import type { EventView, SubmissionView, Winner } from "@/lib/hackathons/model";
import { useMe } from "@/lib/users/client";
import { qusdcAddress } from "@/lib/contracts";
import { chainConfig } from "@/lib/chains";
import { slugForChainId } from "@/lib/explorer/network";
import { truncateAddress, truncateHash } from "@/lib/wallet";
import { cn } from "@/lib/utils";
import { Loading } from "@/components/shared/Loading";

export const Route = createFileRoute("/hackathons/$id/judge")({
  head: () => ({ meta: [{ title: "Judging: DevStation" }] }),
  component: JudgePage,
});

function JudgePage() {
  const { id } = Route.useParams();
  const q = useHackathon(id);
  if (q.isLoading) return <Loading label="Loading hackathon" className="py-16" />;
  if (q.isError || !q.data)
    return <p className="p-8 font-mono text-xs text-danger">{(q.error as Error)?.message}</p>;
  const e = q.data.event;
  if (e.role === "builder")
    return (
      <div className="p-8 font-mono text-xs text-muted-foreground">
        Only this event's judges and organisers can open judging. If that is you, connect that
        wallet and sign once.{" "}
        <Link to="/hackathons/$id" params={{ id }} className="text-primary hover:underline">
          Back to the event
        </Link>
      </div>
    );
  return <Judging event={e} viewer={q.data.viewer} />;
}

function Judging({ event: e, viewer }: { event: EventView; viewer: string | null }) {
  const ranked = [...e.submissions].sort(
    (a, b) => (e.summaries[b.id]?.average ?? -1) - (e.summaries[a.id]?.average ?? -1),
  );
  // Bounty claims are reviewed in the order they came in: the first valid
  // claim wins.
  const ordered = e.kind === "bounty" ? [...e.submissions].sort((a, b) => a.at - b.at) : ranked;

  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "Hackathons", e.title, "Judging"]}
        title="Judging"
        subtitle={`${e.title} · ${e.entryCount ?? 0} ${e.entryCount === 1 ? "entry" : "entries"}`}
      />
      <div className="space-y-8 px-5 py-4 sm:px-8 sm:py-6 lg:px-12">
        <Section
          title={e.kind === "bounty" ? "Claims, oldest first" : "Entries, best scored first"}
        >
          {ordered.length === 0 ? (
            <p className="font-mono text-xs text-meta">No entries yet.</p>
          ) : (
            <ul className="space-y-3">
              {ordered.map((s) => (
                <EntryRow key={s.id} s={s} event={e} viewer={viewer} />
              ))}
            </ul>
          )}
        </Section>
        {e.role === "organiser" && <Winners event={e} viewer={viewer} />}
      </div>
    </div>
  );
}

function Check3({
  ok,
  label,
  title,
}: {
  ok: boolean | null | undefined;
  label: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10.5px]",
        ok === true
          ? "border-success/40 text-success"
          : ok === false
            ? "border-danger/40 text-danger"
            : "border-border text-meta",
      )}
    >
      {ok === true ? (
        <Check className="h-3 w-3" />
      ) : ok === false ? (
        <X className="h-3 w-3" />
      ) : (
        <CircleHelp className="h-3 w-3" />
      )}
      {label}
    </span>
  );
}

function EntryRow({
  s,
  event: e,
  viewer,
}: {
  s: SubmissionView;
  event: EventView;
  viewer: string | null;
}) {
  const refresh = useRefreshHackathon();
  const basis = `${s.chainId}:${s.contract}:${[s.wallet, ...s.members].join(",")}`;
  const proofQ = useEntryProof(e.id, s.id, basis, !!s.contract);
  const proof = proofQ.data ?? undefined;
  const mine = e.scores.find((x) => x.submissionId === s.id && x.judge === viewer?.toLowerCase());
  // A score and note being written, and a claim review note, are kept as
  // drafts so leaving or reloading the page does not lose them.
  const [scoreDraft, setScoreDraft, clearScoreDraft] = useDraft(`hackathon-score:${e.id}:${s.id}`, {
    value: mine?.score ?? 5,
    note: mine?.note ?? "",
  });
  const { value, note } = scoreDraft;
  const setValue = fieldSetter(setScoreDraft, "value");
  const setNote = fieldSetter(setScoreDraft, "note");
  const [reviewNote, setReviewNote, clearReviewDraft] = useDraft(
    `hackathon-review:${e.id}:${s.id}`,
    s.claim?.note ?? "",
  );
  const [busy, setBusy] = useState(false);
  const summary = e.summaries[s.id];
  const net = slugForChainId(s.chainId);
  const others = e.scores.filter((x) => x.submissionId === s.id && x.note);

  const send = async (body: Record<string, unknown>, done: string, sent: () => void) => {
    setBusy(true);
    try {
      await hackathonAction({ id: e.id, ...body });
      sent();
      toast.success(done);
      refresh(e.id);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="rounded border border-border bg-surface p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="font-mono text-sm font-semibold text-foreground">{s.title}</div>
          <div className="font-mono text-[11px] text-meta">
            {s.team ? `${s.team} · ` : ""}
            <Person address={s.wallet ?? s.entrant} />
            {s.members.length > 0 && (
              <>
                {" with "}
                {s.members.map((m, i) => (
                  <span key={m}>
                    {i > 0 && ", "}
                    <Person address={m} />
                  </span>
                ))}
              </>
            )}
            {s.track ? ` · ${e.tracks.find((t) => t.id === s.track)?.name ?? s.track}` : ""}
          </div>
        </div>
        <div className="text-right font-mono text-xs">
          <div className="text-foreground">{summary?.average ?? "—"} / 10</div>
          <div className="text-meta">{summary?.count ?? 0} scores</div>
        </div>
      </div>
      <p className="mt-2 whitespace-pre-wrap text-sm text-foreground">{s.description}</p>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px]">
        {s.contract ? (
          <Link
            to="/explorer/$network/address/$hash"
            params={{ network: net, hash: s.contract }}
            className="text-primary hover:underline"
          >
            {net === "mainnet" ? "Mainnet" : "Testnet"} contract {truncateAddress(s.contract)}
          </Link>
        ) : (
          <span className="text-meta">No contract</span>
        )}
        {s.appUrl && <OutLink href={s.appUrl}>Live app</OutLink>}
        {s.repoUrl && <OutLink href={s.repoUrl}>Code</OutLink>}
        {s.videoUrl && <OutLink href={s.videoUrl}>Video</OutLink>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {!s.contract ? (
          <span className="font-mono text-[10.5px] text-meta">
            No contract to check on chain: judge it on its app and code.
          </span>
        ) : proofQ.isLoading ? (
          <span className="font-mono text-[10.5px] text-meta">Checking on chain…</span>
        ) : (
          <>
            <Check3 ok={proof?.isContract} label="Contract on chain" />
            <Check3
              ok={proof?.verified}
              label={proof?.contractName ? `Verified: ${proof.contractName}` : "Source verified"}
            />
            <Check3
              ok={proof?.builtByEntrant}
              label="Deployed by the team"
              title={
                proof?.creator
                  ? `Created by ${proof.creator}. The team is the entrant and teammates who accepted their invitation.`
                  : "Creator not known to the explorer yet"
              }
            />
            <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
              {proof?.transactions ?? "?"} transactions
            </span>
            {(!proof ||
              [proof.isContract, proof.verified, proof.builtByEntrant].includes(null)) && (
              <button
                onClick={() => proofQ.refetch()}
                className="font-mono text-[10.5px] text-primary hover:underline"
              >
                Check again
              </button>
            )}
          </>
        )}
      </div>
      {others.length > 0 && (
        <ul className="mt-2 space-y-0.5 font-mono text-[11px] text-muted-foreground">
          {others.map((o) => (
            <li key={o.judge}>
              <Person address={o.judge} />: {o.score}/10 · {o.note}
            </li>
          ))}
        </ul>
      )}
      {e.kind === "bounty" && s.claim && (
        <div className="mt-3 space-y-2 rounded border border-border px-3 py-2">
          <div className="font-mono text-[11px]">
            Claim:{" "}
            <span
              className={
                s.claim.status === "accepted"
                  ? "text-success"
                  : s.claim.status === "rejected"
                    ? "text-danger"
                    : "text-meta"
              }
            >
              {s.claim.status}
            </span>
            {s.claim.note && <span className="text-muted-foreground"> · {s.claim.note}</span>}
          </div>
          {e.role === "organiser" && !e.winnersPublishedAt && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={cn(inputCls, "min-w-[200px] flex-1")}
                value={reviewNote}
                onChange={(v) => setReviewNote(v.target.value)}
                placeholder="Why (shown to the claimant)"
                maxLength={1000}
              />
              <button
                disabled={busy}
                onClick={() =>
                  send(
                    {
                      action: "review",
                      review: { submissionId: s.id, status: "accepted", note: reviewNote },
                    },
                    "Claim accepted",
                    clearReviewDraft,
                  )
                }
                className={ghostCls}
              >
                <ThumbsUp className="h-3.5 w-3.5" /> Accept
              </button>
              <button
                disabled={busy}
                onClick={() =>
                  send(
                    {
                      action: "review",
                      review: { submissionId: s.id, status: "rejected", note: reviewNote },
                    },
                    "Claim rejected",
                    clearReviewDraft,
                  )
                }
                className={cn(ghostCls, "text-danger")}
              >
                <ThumbsDown className="h-3.5 w-3.5" /> Reject
              </button>
            </div>
          )}
        </div>
      )}
      {!e.winnersPublishedAt && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label={`Your score: ${value}`}>
            <input
              type="range"
              min={0}
              max={10}
              value={value}
              onChange={(v) => setValue(Number(v.target.value))}
              className="w-40 accent-primary"
              aria-label="Score from 0 to 10"
            />
          </Field>
          <input
            className={cn(inputCls, "min-w-[200px] flex-1")}
            value={note}
            onChange={(v) => setNote(v.target.value)}
            placeholder="Note for the other judges (optional)"
            maxLength={1000}
          />
          <button
            onClick={() =>
              send(
                { action: "score", score: { submissionId: s.id, score: value, note } },
                "Score saved",
                clearScoreDraft,
              )
            }
            disabled={busy}
            className={ghostCls}
          >
            <Save className="h-3.5 w-3.5" /> {mine ? "Update" : "Save"} score
          </button>
        </div>
      )}
    </li>
  );
}

// --- payouts sent but not yet recorded -------------------------------------------
//
// A payment is kept in this browser from the moment the wallet returns its
// hash until the server has recorded it, so a failed or interrupted
// recording never loses the hash (and nobody pays twice to "try again").

const PENDING_KEY = "devstation-hackathon-payouts-v1";
interface PendingPayout {
  hash: string;
  chainId: number;
  at: number;
}
type PendingMap = Record<string, PendingPayout>;
const pendingKey = (eventId: string, winnerId: string) => `${eventId}|${winnerId}`;

function readPending(): PendingMap {
  try {
    return JSON.parse(localStorage.getItem(PENDING_KEY) ?? "{}") as PendingMap;
  } catch {
    return {};
  }
}
function writePending(next: PendingMap) {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(next));
  } catch {
    /* storage full or blocked: the hash is still shown on screen */
  }
}

function usePendingPayouts() {
  const [pending, setPending] = useState<PendingMap>({});
  useEffect(() => setPending(readPending()), []);
  const update = (change: (cur: PendingMap) => PendingMap) => {
    const next = change(readPending());
    writePending(next);
    setPending(next);
  };
  return {
    pending,
    keep: (key: string, p: PendingPayout) => update((cur) => ({ ...cur, [key]: p })),
    forget: (key: string) =>
      update((cur) => {
        const next = { ...cur };
        delete next[key];
        return next;
      }),
  };
}

interface Pick {
  submissionId: string;
  prizeId: string;
}

const netName = (chainId: number | null | undefined) =>
  chainId === 1990 ? "QIE Mainnet" : chainId === 1983 ? "QIE Testnet" : "";

function Winners({ event: e }: { event: EventView; viewer: string | null }) {
  const refresh = useRefreshHackathon();
  const config = useConfig();
  const { isConnected, address } = useAccount();
  const published = !!e.winnersPublishedAt;
  // Picks being made are kept as a draft until saved (payouts are kept
  // separately, below).
  const [picks, setPicks, clearPicksDraft] = useDraft<Pick[]>(
    published ? null : `hackathon-winners:${e.id}`,
    e.winners.map(({ submissionId, prizeId }) => ({ submissionId, prizeId })),
  );
  const [busy, setBusy] = useState(false);
  const [paste, setPaste] = useState<Record<string, string>>({});
  const { pending, keep, forget } = usePendingPayouts();
  const eligible =
    e.kind === "bounty"
      ? e.submissions.filter((s) => s.claim?.status === "accepted")
      : e.submissions;
  // The session (who the server records as paying) must be the wallet that
  // signs the payment, or the payment goes out and cannot be recorded.
  // Payouts are recorded against the account's linked wallet, so the wallet
  // that pays must be that one.
  const me = useMe();
  const linked = me.data?.user?.wallet?.address ?? null;
  const mismatch = isConnected && !!address && address.toLowerCase() !== (linked ?? "");

  const add = () => {
    const prize = e.prizes[picks.length] ?? e.prizes[0];
    if (!prize) return toast.error("Add a prize to the event first.");
    setPicks((p) => [...p, { submissionId: eligible[0]?.id ?? "", prizeId: prize.id }]);
  };

  const save = async (publish: boolean) => {
    if (
      publish &&
      !confirm("Publish the winners? Everyone will see them, and they cannot be changed.")
    )
      return;
    setBusy(true);
    try {
      await hackathonAction({ action: "winners", id: e.id, publish, winners: { winners: picks } });
      clearPicksDraft();
      toast.success(publish ? "Winners published" : "Saved");
      refresh(e.id);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const record = async (w: Winner, txHash: string) => {
    await hackathonAction({ action: "payout", id: e.id, winner: w.id, txHash });
    forget(pendingKey(e.id, w.id));
    toast.success("Payout checked on chain and recorded");
    refresh(e.id);
  };

  // Pay with the connected wallet: DevStation's approval screen shows it.
  const pay = async (w: Winner) => {
    const entry = e.submissions.find((s) => s.id === w.submissionId);
    if (!entry || !w.chainId) return;
    if (!entry.wallet) return toast.error("The winner has not linked a wallet for payouts yet.");
    if (!isConnected) return toast.error("Connect the organiser wallet first.");
    if (mismatch) return toast.error("Sign in with this wallet first (see above).");
    const key = pendingKey(e.id, w.id);
    if (pending[key]) return toast.error("A payment for this prize is waiting to be recorded.");
    const chainId = w.chainId;
    setBusy(true);
    try {
      // A refused or failed switch stops here, with the reason, rather than
      // going on to ask the wallet to pay on whatever network it is on.
      try {
        await switchChain(config, { chainId });
      } catch (err) {
        const why =
          (err as { shortMessage?: string; message?: string }).shortMessage ??
          (err as Error).message;
        throw new Error(
          `The wallet did not switch to the payout network; nothing was sent. ${why}`,
        );
      }
      let hash: Hex;
      if (w.currency === "QIE") {
        hash = await sendTransaction(config, {
          to: entry.wallet as Hex,
          value: parseEther(w.amount),
          chainId,
        });
      } else {
        const token = qusdcAddress(chainId);
        if (!token) throw new Error("QUSDC is not available on this network.");
        const client = getPublicClient(config, { chainId });
        const decimals = await client!.readContract({
          address: token,
          abi: erc20Abi,
          functionName: "decimals",
        });
        hash = await writeContract(config, {
          address: token,
          abi: erc20Abi,
          functionName: "transfer",
          args: [entry.wallet as Hex, parseUnits(w.amount, decimals)],
          chainId,
        });
      }
      // Kept before anything else can fail: the money has left.
      keep(key, { hash, chainId, at: Date.now() });
      setPaste((p) => ({ ...p, [w.id]: hash }));
      toast.message("Payment sent; checking it on chain…");
      await getPublicClient(config, { chainId })!.waitForTransactionReceipt({
        hash,
        timeout: 120_000,
      });
      await record(w, hash);
    } catch (err) {
      const m =
        (err as { shortMessage?: string; message?: string }).shortMessage ?? (err as Error).message;
      toast.error(m.slice(0, 200));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={published ? "Winners (published)" : "Winners"}>
      {!published && (
        <>
          <p className="font-mono text-[11px] text-meta">
            Pick the winning entries. Save keeps them private to organisers; publish shows them to
            everyone
            {e.kind === "bounty"
              ? ". Only accepted claims can win."
              : ", once submissions have closed."}{" "}
            Amounts and networks come from the event&apos;s prizes.
          </p>
          <ul className="space-y-2">
            {picks.map((p, i) => {
              const prize = e.prizes.find((x) => x.id === p.prizeId);
              return (
                <li key={i} className="flex flex-wrap items-center gap-2">
                  <select
                    className={cn(inputCls, "w-auto min-w-[160px]")}
                    value={p.prizeId}
                    onChange={(v) =>
                      setPicks((all) =>
                        all.map((x, j) => (j === i ? { ...x, prizeId: v.target.value } : x)),
                      )
                    }
                  >
                    {e.prizes.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.label}
                      </option>
                    ))}
                  </select>
                  <select
                    className={cn(inputCls, "w-auto min-w-[200px] flex-1")}
                    value={p.submissionId}
                    onChange={(v) =>
                      setPicks((all) =>
                        all.map((x, j) => (j === i ? { ...x, submissionId: v.target.value } : x)),
                      )
                    }
                  >
                    {eligible.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title} ({e.summaries[s.id]?.average ?? "—"})
                      </option>
                    ))}
                  </select>
                  <span className="font-mono text-xs text-muted-foreground">
                    {prize ? money(prize.amount, prize.currency) : "—"}
                    {prize?.chainId ? ` on ${netName(prize.chainId)}` : ""}
                  </span>
                  <button
                    onClick={() => setPicks((all) => all.filter((_, j) => j !== i))}
                    className="text-meta hover:text-danger"
                    aria-label="Remove"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={add}
              disabled={!eligible.length || !e.prizes.length}
              className={ghostCls}
            >
              <Plus className="h-3.5 w-3.5" /> Add winner
            </button>
            <button onClick={() => save(false)} disabled={busy} className={ghostCls}>
              <Save className="h-3.5 w-3.5" /> Save
            </button>
            <button
              onClick={() => save(true)}
              disabled={
                busy ||
                !picks.length ||
                !(e.phase === "judging" || (e.kind === "bounty" && e.phase === "open"))
              }
              className={buttonCls}
            >
              <Megaphone className="h-3.5 w-3.5" /> Publish winners
            </button>
          </div>
        </>
      )}

      {published && mismatch && (
        <div className="flex flex-wrap items-center gap-2 rounded border border-warning/40 px-3 py-2 font-mono text-[11px] text-warning">
          <span className="flex-1">
            {linked ? (
              <>
                Your account's payout wallet is <Person address={linked} /> but the connected wallet
                is <Person address={address!} />. Prizes are recorded as paid by the linked wallet:
                connect it, or link this one, before paying.
              </>
            ) : (
              <>
                Link the connected wallet <Person address={address!} /> to your account before
                paying: prizes are recorded as paid by your linked wallet.
              </>
            )}
          </span>
          <Link to="/hackathons/account" className={ghostCls}>
            <LogIn className="h-3.5 w-3.5" /> Manage payout wallet
          </Link>
        </div>
      )}

      {e.winners.length > 0 && (
        <ul className="divide-y divide-border rounded border border-border">
          {e.winners.map((w) => {
            const s = e.submissions.find((x) => x.id === w.submissionId);
            const waiting = pending[pendingKey(e.id, w.id)];
            const typed = paste[w.id] ?? waiting?.hash ?? "";
            return (
              <li key={w.id} className="space-y-2 px-3 py-2 font-mono text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="text-primary">{w.prize}</span> · {s?.title} ·{" "}
                    {s && (
                      <Person address={s.wallet ?? s.entrant} className="text-muted-foreground" />
                    )}
                  </span>
                  <span className="text-foreground">
                    {money(w.amount, w.currency)}
                    {w.chainId ? ` on ${netName(w.chainId)}` : ""}
                  </span>
                </div>
                {w.payout ? (
                  <div className="text-success">
                    Paid, checked on chain:{" "}
                    <OutLink
                      href={`${chainConfig(w.payout.chainId).explorerUrl.replace(/\/$/, "")}/tx/${w.payout.txHash}`}
                    >
                      {truncateHash(w.payout.txHash)}
                    </OutLink>
                  </div>
                ) : w.currency === "USDT" ? (
                  <div className="text-meta">USDT prizes are paid by QIE outside DevStation.</div>
                ) : !published ? (
                  <div className="text-meta">Publish the winners to pay them.</div>
                ) : (
                  <div className="space-y-1">
                    {waiting && (
                      <div className="text-warning">
                        A payment was sent ({truncateHash(waiting.hash)}) but is not recorded yet.
                        Check and record it below; do not pay again.{" "}
                        <button
                          className="text-meta underline hover:text-danger"
                          onClick={() => {
                            if (
                              confirm(
                                "Forget this payment? Only do this if it failed on chain; otherwise the winner would be paid twice.",
                              )
                            )
                              forget(pendingKey(e.id, w.id));
                          }}
                        >
                          It failed: forget it
                        </button>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => pay(w)}
                        disabled={busy || !!waiting || mismatch}
                        className={buttonCls}
                      >
                        <Coins className="h-3.5 w-3.5" /> Pay {money(w.amount, w.currency)}
                      </button>
                      <span className="text-meta">or record a payment made elsewhere:</span>
                      <input
                        className={cn(inputCls, "w-auto min-w-[220px] flex-1")}
                        placeholder="0x… transaction hash"
                        value={typed}
                        onChange={(v) => setPaste((p) => ({ ...p, [w.id]: v.target.value.trim() }))}
                      />
                      <button
                        disabled={busy || !/^0x[0-9a-fA-F]{64}$/.test(typed)}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await record(w, typed);
                          } catch (err) {
                            toast.error((err as Error).message);
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className={ghostCls}
                      >
                        Check and record
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
