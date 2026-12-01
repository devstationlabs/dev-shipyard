import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { Award, Flag, Plus, Send } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PhaseChip, buttonCls, money, relative } from "@/components/hackathons/bits";
import { useHackathons } from "@/lib/hackathons/client";
import { SignInHint } from "@/components/hackathons/SignIn";
import type { EventKind, EventSummary } from "@/lib/hackathons/model";
import { truncateAddress } from "@/lib/wallet";
import { cn } from "@/lib/utils";

// Hackathons and bounties on QIE. Opened from a deploy screen ("Submit to a
// hackathon"), it carries the contract along and each open event offers
// "Submit here" with it filled in.

const search = z.object({
  kind: z.enum(["hackathon", "bounty"]).optional(),
  chainId: z.coerce.number().optional(),
  contract: z
    .string()
    .regex(/^0x[a-fA-F0-9]{40}$/)
    .optional(),
  app: z.string().max(300).optional(),
});

export const Route = createFileRoute("/hackathons/")({
  head: () => ({ meta: [{ title: "Hackathons and bounties: DevStation" }] }),
  validateSearch: search,
  component: HackathonsPage,
});

function HackathonsPage() {
  const s = Route.useSearch();
  const [kind, setKind] = useState<EventKind>(s.kind ?? "hackathon");
  const list = useHackathons();
  const carrying =
    s.contract && s.chainId ? { contract: s.contract, chainId: s.chainId, app: s.app } : null;
  const events = (list.data?.events ?? []).filter((e) => e.kind === kind);
  const order = ["open", "upcoming", "judging", "ended", "draft"];
  events.sort((a, b) => order.indexOf(a.phase) - order.indexOf(b.phase) || a.deadline - b.deadline);

  return (
    <div>
      <PageHeader
        breadcrumb={["DevStation", "Hackathons"]}
        title="Hackathons and bounties"
        subtitle="Build on QIE, submit what you deployed, get paid"
        action={
          list.data?.canCreate ? (
            <Link to="/hackathons/new" className={buttonCls}>
              <Plus className="h-3.5 w-3.5" /> Create event
            </Link>
          ) : undefined
        }
      />
      <div className="space-y-6 px-5 py-4 sm:px-8 sm:py-6 lg:px-12">
        {list.data && <SignInHint viewer={list.data.viewer} />}
        {carrying && (
          <div className="flex items-start gap-2 rounded border border-primary/40 bg-primary/5 px-3 py-2 font-mono text-xs text-foreground">
            <Send className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
            <span>
              Choose an event to submit{" "}
              <span className="text-primary">{truncateAddress(carrying.contract)}</span> to. Your
              contract and links are filled in for you.
            </span>
          </div>
        )}

        <div className="flex gap-1 border-b border-border" role="tablist">
          {(["hackathon", "bounty"] as const).map((k) => (
            <button
              key={k}
              role="tab"
              aria-selected={kind === k}
              onClick={() => setKind(k)}
              className={cn(
                "-mb-px border-b-2 px-3 py-2 font-mono text-xs",
                kind === k
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {k === "hackathon" ? "Hackathons" : "Bounties"}
            </button>
          ))}
        </div>

        {list.isLoading ? (
          <p className="font-mono text-xs text-meta">Loading…</p>
        ) : list.isError ? (
          <p className="font-mono text-xs text-danger">{(list.error as Error).message}</p>
        ) : events.length === 0 ? (
          <div className="rounded border border-dashed border-border p-8 text-center">
            {kind === "hackathon" ? (
              <Flag className="mx-auto h-5 w-5 text-meta" />
            ) : (
              <Award className="mx-auto h-5 w-5 text-meta" />
            )}
            <p className="mt-2 font-mono text-xs text-muted-foreground">
              No {kind === "hackathon" ? "hackathons" : "bounties"} yet. QIE and partners post them
              here.
            </p>
          </div>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {events.map((e) => (
              <EventCard key={e.id} event={e} carrying={carrying} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function EventCard({
  event: e,
  carrying,
}: {
  event: EventSummary;
  carrying: { contract: string; chainId: number; app?: string } | null;
}) {
  return (
    <li className="flex flex-col rounded border border-border bg-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <Link
          to="/hackathons/$id"
          params={{ id: e.id }}
          className="font-mono text-sm font-semibold text-foreground hover:text-primary"
        >
          {e.title}
        </Link>
        <PhaseChip phase={e.phase} />
      </div>
      <p className="mt-1 font-mono text-[11px] text-meta">by {e.host}</p>
      {e.tagline && <p className="mt-2 text-sm text-muted-foreground">{e.tagline}</p>}
      <dl className="mt-3 grid grid-cols-3 gap-2 font-mono text-[11px]">
        <div>
          <dt className="text-meta">Prizes</dt>
          <dd className="text-foreground">
            {e.prizePool.length
              ? e.prizePool.map((p) => money(p.amount, p.currency)).join(" + ")
              : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-meta">{e.phase === "upcoming" ? "Opens" : "Deadline"}</dt>
          <dd className="text-foreground">
            {relative(e.phase === "upcoming" ? e.startsAt : e.deadline)}
          </dd>
        </div>
        <div>
          <dt className="text-meta">Entries</dt>
          <dd className="text-foreground">
            {e.entries} · {e.participants} joined
          </dd>
        </div>
      </dl>
      {carrying && e.phase === "open" && (
        <Link
          to="/hackathons/$id/submit"
          params={{ id: e.id }}
          search={{ chainId: carrying.chainId, contract: carrying.contract, app: carrying.app }}
          className={cn(buttonCls, "mt-3 self-start")}
        >
          <Send className="h-3.5 w-3.5" /> Submit here
        </Link>
      )}
    </li>
  );
}
