import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useAccount } from "wagmi";
import { toast } from "sonner";
import { CheckCircle2, Gavel, Pencil, Send, UserPlus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { ConnectModal } from "@/components/web3/ConnectModal";
import { SignInHint } from "@/components/hackathons/SignIn";
import { WalletText } from "@/components/builder/BuilderName";
import {
  OutLink,
  PhaseChip,
  Prose,
  Section,
  buttonCls,
  ghostCls,
  money,
  relative,
  when,
} from "@/components/hackathons/bits";
import { hackathonAction, useHackathon, useRefreshHackathon } from "@/lib/hackathons/client";
import type { EventView, Submission } from "@/lib/hackathons/model";
import { slugForChainId } from "@/lib/explorer/network";
import { chainConfig } from "@/lib/chains";
import { truncateAddress, truncateHash } from "@/lib/wallet";

export const Route = createFileRoute("/hackathons/$id/")({
  head: () => ({ meta: [{ title: "Hackathon: DevStation" }] }),
  component: EventPage,
});

function EventPage() {
  const { id } = Route.useParams();
  const q = useHackathon(id);
  if (q.isLoading) return <p className="p-8 font-mono text-xs text-meta">Loading…</p>;
  if (q.isError || !q.data)
    return (
      <div className="p-8 font-mono text-xs">
        <p className="text-danger">{(q.error as Error)?.message ?? "Not found."}</p>
        <Link to="/hackathons" className="mt-2 inline-block text-primary hover:underline">
          All hackathons
        </Link>
      </div>
    );
  return <EventBody event={q.data.event} viewer={q.data.viewer} />;
}

function EventBody({ event: e, viewer }: { event: EventView; viewer: string | null }) {
  const { isConnected } = useAccount();
  const refresh = useRefreshHackathon();
  const [connect, setConnect] = useState(false);
  const [busy, setBusy] = useState(false);
  const canJoin = (e.phase === "upcoming" || e.phase === "open") && !e.registered;
  const judge = e.role === "judge" || e.role === "organiser";

  const join = async () => {
    if (!isConnected) return setConnect(true);
    setBusy(true);
    try {
      await hackathonAction({ action: "register", id: e.id });
      toast.success(`You're in: ${e.title}`);
      refresh(e.id);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const winnerOf = (s: Submission) => e.winners.filter((w) => w.submissionId === s.id);

  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "Hackathons", e.title]}
        title={e.title}
        subtitle={e.tagline || `${e.kind === "bounty" ? "Bounty" : "Hackathon"} by ${e.host}`}
      />
      <div className="space-y-8 px-5 py-4 sm:px-8 sm:py-6 lg:px-12">
        <SignInHint viewer={viewer} eventId={e.id} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 font-mono text-xs">
          <PhaseChip phase={e.phase} />
          <span className="text-muted-foreground">
            by{" "}
            {e.hostUrl ? (
              <OutLink href={e.hostUrl}>{e.host}</OutLink>
            ) : (
              <span className="text-foreground">{e.host}</span>
            )}
          </span>
          <span className="text-muted-foreground">
            Opens <span className="text-foreground">{when(e.startsAt)}</span>
          </span>
          <span className="text-muted-foreground">
            Deadline <span className="text-foreground">{when(e.deadline)}</span> (
            {relative(e.deadline)})
          </span>
          {e.resultsBy && (
            <span className="text-muted-foreground">
              Results by <span className="text-foreground">{when(e.resultsBy)}</span>
            </span>
          )}
          <span className="text-muted-foreground">
            {e.participantCount} joined · {e.entryCount} {e.entryCount === 1 ? "entry" : "entries"}
          </span>
          <span className="text-muted-foreground">
            {e.chains.map((c) => (c === 1990 ? "QIE Mainnet" : "QIE Testnet")).join(" or ")}
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {canJoin && (
            <button onClick={join} disabled={busy} className={ghostCls}>
              <UserPlus className="h-3.5 w-3.5" />{" "}
              {e.kind === "bounty" ? "I'm working on it" : "Join"}
            </button>
          )}
          {e.registered && e.phase !== "ended" && (
            <span className="inline-flex items-center gap-1 px-1 font-mono text-xs text-success">
              <CheckCircle2 className="h-3.5 w-3.5" /> You're in
            </span>
          )}
          {e.phase === "open" && (
            <Link to="/hackathons/$id/submit" params={{ id: e.id }} className={buttonCls}>
              <Send className="h-3.5 w-3.5" />{" "}
              {e.mine
                ? "Edit your entry"
                : e.kind === "bounty"
                  ? "Submit a claim"
                  : "Submit a project"}
            </Link>
          )}
          {judge && (
            <Link to="/hackathons/$id/judge" params={{ id: e.id }} className={ghostCls}>
              <Gavel className="h-3.5 w-3.5" />{" "}
              {e.role === "organiser" ? "Judge and award" : "Judge"}
            </Link>
          )}
          {e.role === "organiser" && !e.winnersPublishedAt && (
            <Link to="/hackathons/new" search={{ edit: e.id }} className={ghostCls}>
              <Pencil className="h-3.5 w-3.5" /> Edit event
            </Link>
          )}
        </div>

        {e.winners.length > 0 && (
          <Section
            title={e.winnersPublishedAt ? "Winners" : "Winners (draft, only organisers see this)"}
          >
            <ul className="divide-y divide-border rounded border border-border">
              {e.winners.map((w, i) => {
                const s = e.submissions.find((x) => x.id === w.submissionId);
                return (
                  <li
                    key={i}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 font-mono text-xs"
                  >
                    <span>
                      <span className="text-primary">{w.prize}</span> ·{" "}
                      <span className="text-foreground">{s?.title ?? "entry"}</span>{" "}
                      {s && <WalletText address={s.wallet} className="text-muted-foreground" />}
                    </span>
                    <span className="text-muted-foreground">
                      {money(w.amount, w.currency)}
                      {w.payout ? (
                        <>
                          {" · paid "}
                          <OutLink
                            href={`${chainConfig(w.payout.chainId).explorerUrl.replace(/\/$/, "")}/tx/${w.payout.txHash}`}
                          >
                            {truncateHash(w.payout.txHash)}
                          </OutLink>
                        </>
                      ) : w.currency === "USDT" ? (
                        " · paid by QIE"
                      ) : (
                        " · not paid yet"
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Section>
        )}

        {e.description && (
          <Section title="About">
            <Prose text={e.description} />
          </Section>
        )}

        {e.prizes.length > 0 && (
          <Section title={e.kind === "bounty" ? "Reward" : "Prizes"}>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {e.prizes.map((p, i) => (
                <li
                  key={i}
                  className="rounded border border-border bg-surface px-3 py-2 font-mono text-xs"
                >
                  <div className="text-foreground">{p.label}</div>
                  <div className="text-primary">{money(p.amount, p.currency)}</div>
                  {p.track && (
                    <div className="text-meta">
                      {e.tracks.find((t) => t.id === p.track)?.name ?? p.track}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {e.prizes.some((p) => p.currency === "USDT") && (
              <p className="font-mono text-[10px] text-meta">
                USDT prizes are paid by QIE directly.
              </p>
            )}
          </Section>
        )}

        {e.tracks.length > 0 && (
          <Section title="Tracks">
            <ul className="grid gap-2 sm:grid-cols-2">
              {e.tracks.map((t) => (
                <li key={t.id} className="rounded border border-border px-3 py-2">
                  <div className="font-mono text-xs text-foreground">{t.name}</div>
                  {t.description && (
                    <p className="mt-1 text-sm text-muted-foreground">{t.description}</p>
                  )}
                </li>
              ))}
            </ul>
          </Section>
        )}

        {e.criteria && (
          <Section title="Acceptance criteria">
            <Prose text={e.criteria} />
          </Section>
        )}
        {e.rules && (
          <Section title="Rules">
            <Prose text={e.rules} />
          </Section>
        )}

        <Section
          title={e.submissions.length && e.phase === "open" && !judge ? "Your entry" : "Entries"}
        >
          {e.submissions.length === 0 ? (
            <p className="font-mono text-xs text-meta">
              {e.phase === "open" || e.phase === "upcoming"
                ? `Entries are shown here when submissions close. ${e.entryCount} so far.`
                : "No entries."}
            </p>
          ) : (
            <ul className="grid gap-3 md:grid-cols-2">
              {e.submissions.map((s) => (
                <EntryCard key={s.id} s={s} event={e} prizes={winnerOf(s).map((w) => w.prize)} />
              ))}
            </ul>
          )}
        </Section>
      </div>
      {connect && <ConnectModal onClose={() => setConnect(false)} />}
    </div>
  );
}

export function EntryCard({
  s,
  event,
  prizes,
}: {
  s: Submission;
  event: EventView;
  prizes: string[];
}) {
  const net = slugForChainId(s.chainId);
  const track = event.tracks.find((t) => t.id === s.track);
  return (
    <li className="rounded border border-border bg-surface p-3">
      <div className="flex items-start justify-between gap-2">
        <span className="font-mono text-sm font-semibold text-foreground">{s.title}</span>
        {prizes.map((p) => (
          <span
            key={p}
            className="rounded border border-primary/40 px-1.5 py-0.5 font-mono text-[10px] text-primary"
          >
            {p}
          </span>
        ))}
      </div>
      <div className="mt-0.5 font-mono text-[11px] text-meta">
        {s.team || <WalletText address={s.wallet} />}
        {track ? ` · ${track.name}` : ""}
      </div>
      {s.tagline && <p className="mt-2 text-sm text-muted-foreground">{s.tagline}</p>}
      <p className="mt-2 line-clamp-4 whitespace-pre-wrap text-sm text-foreground">
        {s.description}
      </p>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px]">
        <Link
          to="/explorer/$network/address/$hash"
          params={{ network: net, hash: s.contract }}
          className="text-primary hover:underline"
        >
          Contract {truncateAddress(s.contract)}
        </Link>
        {s.appUrl && <OutLink href={s.appUrl}>Live app</OutLink>}
        {s.repoUrl && <OutLink href={s.repoUrl}>Code</OutLink>}
        {s.videoUrl && <OutLink href={s.videoUrl}>Video</OutLink>}
      </div>
    </li>
  );
}
