import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAccount, useConfig } from "wagmi";
import { getPublicClient, sendTransaction, switchChain, writeContract } from "wagmi/actions";
import { erc20Abi, parseEther, parseUnits, type Hex } from "viem";
import { toast } from "sonner";
import { Check, CircleHelp, Coins, Megaphone, Plus, Save, X } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { WalletText } from "@/components/builder/BuilderName";
import {
  Field,
  OutLink,
  Section,
  buttonCls,
  ghostCls,
  inputCls,
  money,
} from "@/components/hackathons/bits";
import { hackathonAction, useHackathon, useRefreshHackathon } from "@/lib/hackathons/client";
import type { Currency, EventView, Submission } from "@/lib/hackathons/model";
import type { EntryProof } from "@/lib/hackathons/proof.server";
import { qusdcAddress } from "@/lib/contracts";
import { chainConfig } from "@/lib/chains";
import { slugForChainId } from "@/lib/explorer/network";
import { truncateAddress, truncateHash } from "@/lib/wallet";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/hackathons/$id/judge")({
  head: () => ({ meta: [{ title: "Judging: DevStation" }] }),
  component: JudgePage,
});

function JudgePage() {
  const { id } = Route.useParams();
  const q = useHackathon(id);
  if (q.isLoading) return <p className="p-8 font-mono text-xs text-meta">Loading…</p>;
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
  const proofs = useQuery({
    queryKey: ["hackathon-proofs", e.id, e.submissions.length],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const res = await fetch(`/api/hackathons?id=${encodeURIComponent(e.id)}&proof=1`);
      const body = (await res.json().catch(() => null)) as {
        proofs?: Record<string, EntryProof>;
      } | null;
      return body?.proofs ?? {};
    },
  });
  const ranked = [...e.submissions].sort(
    (a, b) => (e.summaries[b.id]?.average ?? -1) - (e.summaries[a.id]?.average ?? -1),
  );

  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "Hackathons", e.title, "Judging"]}
        title="Judging"
        subtitle={`${e.title} · ${e.entryCount} ${e.entryCount === 1 ? "entry" : "entries"}`}
      />
      <div className="space-y-8 px-5 py-4 sm:px-8 sm:py-6 lg:px-12">
        <Section title="Entries, best scored first">
          {ranked.length === 0 ? (
            <p className="font-mono text-xs text-meta">No entries yet.</p>
          ) : (
            <ul className="space-y-3">
              {ranked.map((s) => (
                <EntryRow
                  key={s.id}
                  s={s}
                  event={e}
                  viewer={viewer}
                  proof={proofs.data?.[s.id]}
                  proofLoading={proofs.isLoading}
                />
              ))}
            </ul>
          )}
        </Section>
        {e.role === "organiser" && <Winners event={e} />}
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
        "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px]",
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
  proof,
  proofLoading,
}: {
  s: Submission;
  event: EventView;
  viewer: string | null;
  proof?: EntryProof;
  proofLoading: boolean;
}) {
  const refresh = useRefreshHackathon();
  const mine = e.scores.find((x) => x.submissionId === s.id && x.judge === viewer?.toLowerCase());
  const [value, setValue] = useState(mine?.score ?? 5);
  const [note, setNote] = useState(mine?.note ?? "");
  const [busy, setBusy] = useState(false);
  const summary = e.summaries[s.id];
  const net = slugForChainId(s.chainId);
  const others = e.scores.filter((x) => x.submissionId === s.id && x.note);

  const save = async () => {
    setBusy(true);
    try {
      await hackathonAction({
        action: "score",
        id: e.id,
        score: { submissionId: s.id, score: value, note },
      });
      toast.success("Score saved");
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
            <WalletText address={s.wallet} />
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
        <Link
          to="/explorer/$network/address/$hash"
          params={{ network: net, hash: s.contract }}
          className="text-primary hover:underline"
        >
          {net === "mainnet" ? "Mainnet" : "Testnet"} contract {truncateAddress(s.contract)}
        </Link>
        {s.appUrl && <OutLink href={s.appUrl}>Live app</OutLink>}
        {s.repoUrl && <OutLink href={s.repoUrl}>Code</OutLink>}
        {s.videoUrl && <OutLink href={s.videoUrl}>Video</OutLink>}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {proofLoading && !proof ? (
          <span className="font-mono text-[10px] text-meta">Checking on chain…</span>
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
                  ? `Created by ${proof.creator}`
                  : "Creator not known to the explorer yet"
              }
            />
            <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              {proof?.transactions ?? "?"} transactions
            </span>
          </>
        )}
      </div>
      {others.length > 0 && (
        <ul className="mt-2 space-y-0.5 font-mono text-[11px] text-muted-foreground">
          {others.map((o) => (
            <li key={o.judge}>
              <WalletText address={o.judge} />: {o.score}/10 · {o.note}
            </li>
          ))}
        </ul>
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
          <button onClick={save} disabled={busy} className={ghostCls}>
            <Save className="h-3.5 w-3.5" /> {mine ? "Update" : "Save"} score
          </button>
        </div>
      )}
    </li>
  );
}

interface Pick {
  submissionId: string;
  prize: string;
  amount: number;
  currency: Currency;
}

function Winners({ event: e }: { event: EventView }) {
  const refresh = useRefreshHackathon();
  const config = useConfig();
  const { isConnected } = useAccount();
  const [picks, setPicks] = useState<Pick[]>(
    e.winners.length
      ? e.winners.map(({ submissionId, prize, amount, currency }) => ({
          submissionId,
          prize,
          amount,
          currency,
        }))
      : [],
  );
  const [busy, setBusy] = useState(false);
  const [paste, setPaste] = useState<Record<number, string>>({});
  const published = !!e.winnersPublishedAt;

  const add = () => {
    const prize = e.prizes[picks.length] ?? e.prizes[0];
    setPicks((p) => [
      ...p,
      {
        submissionId: e.submissions[0]?.id ?? "",
        prize: prize?.label ?? "Winner",
        amount: prize?.amount ?? 1,
        currency: prize?.currency ?? "QUSDC",
      },
    ]);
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
      toast.success(publish ? "Winners published" : "Saved");
      refresh(e.id);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const record = async (index: number, txHash: string, chainId: number) => {
    await hackathonAction({ action: "payout", id: e.id, index, txHash, chainId });
    toast.success("Payout checked on chain and recorded");
    refresh(e.id);
  };

  // Pay with the connected wallet: DevStation's approval screen shows it.
  const pay = async (index: number) => {
    const w = e.winners[index];
    const entry = e.submissions.find((s) => s.id === w.submissionId);
    if (!w || !entry) return;
    if (!isConnected) return toast.error("Connect the organiser wallet first.");
    const chainId =
      w.currency === "QUSDC"
        ? 1990
        : e.chains.includes(entry.chainId)
          ? entry.chainId
          : e.chains[0];
    setBusy(true);
    try {
      await switchChain(config, { chainId }).catch(() => {});
      let hash: Hex;
      if (w.currency === "QIE") {
        hash = await sendTransaction(config, {
          to: entry.wallet as Hex,
          value: parseEther(String(w.amount)),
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
          args: [entry.wallet as Hex, parseUnits(String(w.amount), decimals)],
          chainId,
        });
      }
      toast.message("Payment sent; checking it on chain…");
      await getPublicClient(config, { chainId })!.waitForTransactionReceipt({
        hash,
        timeout: 120_000,
      });
      await record(index, hash, chainId);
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
            everyone, once submissions have closed.
          </p>
          <ul className="space-y-2">
            {picks.map((p, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2">
                <select
                  className={cn(inputCls, "w-auto min-w-[160px]")}
                  value={p.prize}
                  onChange={(v) => {
                    const prize = e.prizes.find((x) => x.label === v.target.value);
                    setPicks((all) =>
                      all.map((x, j) =>
                        j === i
                          ? {
                              ...x,
                              prize: v.target.value,
                              amount: prize?.amount ?? x.amount,
                              currency: prize?.currency ?? x.currency,
                            }
                          : x,
                      ),
                    );
                  }}
                >
                  {[...new Set([...e.prizes.map((x) => x.label), p.prize])].map((label) => (
                    <option key={label}>{label}</option>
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
                  {e.submissions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} ({e.summaries[s.id]?.average ?? "—"})
                    </option>
                  ))}
                </select>
                <span className="font-mono text-xs text-muted-foreground">
                  {money(p.amount, p.currency)}
                </span>
                <button
                  onClick={() => setPicks((all) => all.filter((_, j) => j !== i))}
                  className="text-meta hover:text-danger"
                  aria-label="Remove"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button onClick={add} disabled={!e.submissions.length} className={ghostCls}>
              <Plus className="h-3.5 w-3.5" /> Add winner
            </button>
            <button onClick={() => save(false)} disabled={busy} className={ghostCls}>
              <Save className="h-3.5 w-3.5" /> Save
            </button>
            <button
              onClick={() => save(true)}
              disabled={busy || e.phase !== "judging" || !picks.length}
              className={buttonCls}
            >
              <Megaphone className="h-3.5 w-3.5" /> Publish winners
            </button>
          </div>
        </>
      )}

      {e.winners.length > 0 && (
        <ul className="divide-y divide-border rounded border border-border">
          {e.winners.map((w, i) => {
            const s = e.submissions.find((x) => x.id === w.submissionId);
            return (
              <li key={i} className="space-y-2 px-3 py-2 font-mono text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="text-primary">{w.prize}</span> · {s?.title} ·{" "}
                    {s && <WalletText address={s.wallet} className="text-muted-foreground" />}
                  </span>
                  <span className="text-foreground">{money(w.amount, w.currency)}</span>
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
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button onClick={() => pay(i)} disabled={busy} className={buttonCls}>
                      <Coins className="h-3.5 w-3.5" /> Pay {money(w.amount, w.currency)}
                      {w.currency === "QUSDC" ? " on Mainnet" : ""}
                    </button>
                    <span className="text-meta">or record a payment made elsewhere:</span>
                    <input
                      className={cn(inputCls, "w-auto min-w-[220px] flex-1")}
                      placeholder="0x… transaction hash"
                      value={paste[i] ?? ""}
                      onChange={(v) => setPaste((p) => ({ ...p, [i]: v.target.value.trim() }))}
                    />
                    <button
                      disabled={busy || !/^0x[0-9a-fA-F]{64}$/.test(paste[i] ?? "")}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const chainId =
                            w.currency === "QUSDC" ? 1990 : (s?.chainId ?? e.chains[0]);
                          await record(i, paste[i]!, chainId);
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
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
