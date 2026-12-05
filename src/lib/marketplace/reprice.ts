// Setting every paid listing of one creator to a single QIE price.
//
// A listing's currency is fixed when it is published (DevStationMarketplace
// refuses to change it under existing buyers), so:
// - a paid QIE listing is updated in place;
// - a paid QUSDC listing is listed again in QIE with the same files, then the
//   QUSDC one is unlisted. Done only for listings nobody has bought: a buyer's
//   access belongs to the listing they paid for, and unlisting it would hide
//   what they bought from the catalog (they keep access either way).
// Free listings stay free. Unlisted and hidden listings are left alone.
//
// The plan is worked out again from the chain before every run, so a run cut
// short (a rejected approval, a closed tab) picks up where it stopped: a QUSDC
// listing whose QIE copy already exists is only unlisted.

import type { Currency, ListingKind, PricingModel } from "./listing";

export interface RepriceListing {
  id: number;
  creator: string;
  price: bigint;
  currency: Currency;
  kind: ListingKind;
  model: PricingModel;
  active: boolean;
  hidden: boolean;
  sales: number;
  deploys: number;
  name: string;
}

export type RepriceStep =
  | { type: "update"; id: number; name: string; from: bigint }
  | {
      type: "relist";
      id: number;
      name: string;
      from: bigint;
      /** The QIE copy, when a run already published it: only the unlisting is left. */
      copyId: number | null;
    }
  | { type: "featured"; from: bigint };

export interface RepricePlan {
  steps: RepriceStep[];
  /** Paid QUSDC listings that were bought: left alone, with the reason shown. */
  skipped: Array<{ id: number; name: string; reason: string }>;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function planReprice(
  listings: RepriceListing[],
  wallet: string,
  target: bigint,
  featured?: { isOwner: boolean; perDay: bigint },
): RepricePlan {
  const mine = listings.filter((l) => same(l.creator, wallet) && !l.hidden);
  const steps: RepriceStep[] = [];
  const skipped: RepricePlan["skipped"] = [];
  const usedCopies = new Set<number>();

  for (const l of mine) {
    if (!l.active || l.price === 0n) continue;
    if (l.currency === "QIE") {
      if (l.price !== target) steps.push({ type: "update", id: l.id, name: l.name, from: l.price });
      continue;
    }
    if (l.sales + l.deploys > 0) {
      skipped.push({
        id: l.id,
        name: l.name,
        reason: "Already bought: change its price in QUSDC instead.",
      });
      continue;
    }
    // A copy from an earlier run: same name, kind and model, in QIE, listed
    // after the original, at the target price.
    const copy = mine.find(
      (c) =>
        c.id > l.id &&
        !usedCopies.has(c.id) &&
        c.active &&
        c.currency === "QIE" &&
        c.price === target &&
        c.name === l.name &&
        c.kind === l.kind &&
        c.model === l.model,
    );
    if (copy) usedCopies.add(copy.id);
    steps.push({ type: "relist", id: l.id, name: l.name, from: l.price, copyId: copy?.id ?? null });
  }

  if (featured?.isOwner && featured.perDay !== target) {
    steps.push({ type: "featured", from: featured.perDay });
  }
  return { steps, skipped };
}

/** Wallet approvals a plan needs: a relist is two (publish, then unlist). */
export function approvalsFor(steps: RepriceStep[]): number {
  return steps.reduce((n, s) => n + (s.type === "relist" && s.copyId === null ? 2 : 1), 0);
}
