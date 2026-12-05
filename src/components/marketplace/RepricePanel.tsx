import { useMemo, useState } from "react";
import { useAccount } from "wagmi";
import { toast } from "sonner";
import { Check, Loader2, Tags } from "lucide-react";
import { useMarketplace } from "@/hooks/useMarketplace";
import { formatAmount, parsePrice, type Currency } from "@/lib/marketplace/listing";
import { approvalsFor, planReprice, type RepriceStep } from "@/lib/marketplace/reprice";
import { txErrorMessage } from "@/lib/web3/tx-error";

// Sets every paid listing of the connected wallet on one network to a single
// QIE price, and, for the contract owner, the featured placement price too.
// Each change is a transaction the wallet approves; nothing is signed here.

const money = (amount: bigint, currency: Currency) =>
  `${formatAmount(amount, currency)} ${currency}`;

function describe(step: RepriceStep, target: string): string {
  if (step.type === "featured") {
    return `Featured placement: ${money(step.from, "QIE")}/day → ${target} QIE/day`;
  }
  if (step.type === "update") return `${step.name}: ${money(step.from, "QIE")} → ${target} QIE`;
  return step.copyId === null
    ? `${step.name}: ${money(step.from, "QUSDC")} → listed again at ${target} QIE, QUSDC one unlisted`
    : `${step.name}: QIE copy is listed, unlist the ${money(step.from, "QUSDC")} one`;
}

export function RepricePanel({ chainId, onDone }: { chainId: number; onDone: () => void }) {
  const { address } = useAccount();
  const market = useMarketplace(chainId);
  const [input, setInput] = useState("0.1");
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState<string[]>([]);
  const [current, setCurrent] = useState<string | null>(null);

  const target = parsePrice(input, "QIE");
  const isOwner =
    !!address &&
    !!market.contractOwner &&
    market.contractOwner.toLowerCase() === address.toLowerCase();

  const plan = useMemo(
    () =>
      address && target !== null && target > 0n
        ? planReprice(market.summaries, address, target, {
            isOwner,
            perDay: market.featuredPrices.QIE,
          })
        : { steps: [], skipped: [] },
    [address, target, market.summaries, isOwner, market.featuredPrices.QIE],
  );

  if (!address || (plan.steps.length === 0 && done.length === 0 && plan.skipped.length === 0)) {
    return null;
  }

  const runStep = async (step: RepriceStep, price: bigint) => {
    if (step.type === "featured") {
      await market.setFeaturedPrice("QIE", price);
      return;
    }
    const listing = await market.fetchListing(step.id);
    if (!listing) throw new Error(`Listing ${step.id} could not be read.`);
    if (step.type === "update") {
      await market.update(step.id, price, true, listing.metadata);
      return;
    }
    if (step.copyId === null) {
      // The same files, so buyers of the QIE listing get exactly what was sold.
      const files = await market.downloadFiles(listing);
      await market.publish({
        kind: listing.kind,
        currency: "QIE",
        model: listing.model,
        price,
        name: listing.name,
        description: listing.description,
        metadata: listing.metadata,
        files,
      });
    }
    await market.update(step.id, listing.price, false, listing.metadata);
  };

  const start = async () => {
    if (target === null || target <= 0n) return;
    setRunning(true);
    setDone([]);
    let completed = 0;
    try {
      for (const step of plan.steps) {
        const label = describe(step, input.trim());
        setCurrent(label);
        await runStep(step, target);
        completed++;
        setDone((d) => [...d, label]);
      }
      toast.success(`All ${completed} changes are on chain.`);
    } catch (e) {
      // The plan is read again from the chain: Start picks up where this stopped.
      toast.error(
        `${txErrorMessage(e, "A change failed.")} ${completed} of ${plan.steps.length} done; press Start to continue.`,
      );
    } finally {
      setCurrent(null);
      setRunning(false);
      await Promise.all([
        market.refetchSummaries(),
        market.refetchMine(),
        market.refetchFeaturedPrices(),
      ]);
      onDone();
    }
  };

  const approvals = approvalsFor(plan.steps);

  return (
    <div className="space-y-3 rounded-lg border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-mono text-xs font-bold text-foreground">
          <Tags className="h-3.5 w-3.5 text-primary" /> Set every paid listing to one QIE price
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={running}
              inputMode="decimal"
              aria-label="Price in QIE"
              className="w-20 rounded border border-border bg-background px-2 py-1 text-right text-foreground focus:border-primary focus:outline-none"
            />
            QIE
          </label>
          <button
            onClick={() => void start()}
            disabled={running || plan.steps.length === 0 || target === null || target <= 0n}
            className="inline-flex items-center gap-1.5 rounded bg-primary px-3 py-1.5 font-mono text-xs font-bold text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
          >
            {running && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {running ? "Working…" : "Start"}
          </button>
        </div>
      </div>
      {target === null && <p className="font-mono text-xs text-danger">Enter a price in QIE.</p>}
      {plan.steps.length > 0 && (
        <>
          <ul className="space-y-1 font-mono text-[11px] text-muted-foreground">
            {plan.steps.map((s) => {
              const label = describe(s, input.trim());
              return (
                <li
                  key={`${s.type}-${"id" in s ? s.id : "f"}`}
                  className="flex items-start gap-1.5"
                >
                  {current === label ? (
                    <Loader2 className="mt-0.5 h-3 w-3 shrink-0 animate-spin text-primary" />
                  ) : (
                    <span className="mt-0.5 h-3 w-3 shrink-0 rounded-full border border-border" />
                  )}
                  {label}
                </li>
              );
            })}
          </ul>
          <p className="font-mono text-[10.5px] text-meta">
            {approvals} wallet {approvals === 1 ? "approval" : "approvals"}, one per change. Free
            listings stay free. A QUSDC listing cannot change currency, so it is listed again in QIE
            with the same files and the QUSDC one is unlisted.
          </p>
        </>
      )}
      {done.length > 0 && (
        <ul className="space-y-1 font-mono text-[11px] text-success">
          {done.map((d) => (
            <li key={d} className="flex items-start gap-1.5">
              <Check className="mt-0.5 h-3 w-3 shrink-0" /> {d}
            </li>
          ))}
        </ul>
      )}
      {plan.skipped.map((s) => (
        <p key={s.id} className="font-mono text-[11px] text-warning">
          {s.name}: {s.reason}
        </p>
      ))}
    </div>
  );
}
