// One builder's marketplace history, from the chain-wide event lists that
// marketplace-logs.server.ts reads (and caches) from the explorer.
//
// Earnings and tips are totals over events. When any list could not be read
// the totals are null, "unavailable": a sum over part of the history is a
// wrong number, and a 0 there read as "this builder has earned nothing".

export interface MarketLog {
  id: number;
  actor: string;
  creator: string;
  currency: number;
  amount: bigint;
  fee: bigint;
  txHash: string;
  at?: number;
}

export interface PublishedLog {
  id: number;
  creator: string;
  currency: number;
  price: bigint;
  txHash: string;
  at?: number;
}

export interface MarketTimelineEvent {
  type: "listing" | "sale" | "deploy-sale" | "tip" | "purchase";
  listingId: number;
  at: number;
  amount: string;
  currency: "QIE" | "QUSDC";
  txHash: string;
  counterparty: string;
}

type Totals = { QIE: bigint; QUSDC: bigint };

export interface MarketSummary {
  events: MarketTimelineEvent[];
  /** Creator's share of sales and paid deploys; null when unavailable. */
  earned: { QIE: string; QUSDC: string } | null;
  tips: { QIE: string; QUSDC: string } | null;
  sales: number | null;
  paidDeploys: number | null;
  tipsReceived: number | null;
  eventsAvailable: boolean;
}

const cur = (code: number): "QIE" | "QUSDC" => (code === 1 ? "QUSDC" : "QIE");
const str = (t: Totals) => ({ QIE: t.QIE.toString(), QUSDC: t.QUSDC.toString() });

/** The timeline and totals for `wallet`, or "unavailable" for whatever list
 *  is null. */
export function summariseMarket(
  wallet: string,
  lists: {
    published: PublishedLog[] | null;
    purchased: MarketLog[] | null;
    deployed: MarketLog[] | null;
    tipped: MarketLog[] | null;
  },
  maxEvents = 200,
): MarketSummary {
  const me = wallet.toLowerCase();
  const { published, purchased, deployed, tipped } = lists;
  const events: MarketTimelineEvent[] = [];
  const earned: Totals = { QIE: 0n, QUSDC: 0n };
  const tips: Totals = { QIE: 0n, QUSDC: 0n };
  let sales = 0;
  let paidDeploys = 0;
  let tipsReceived = 0;

  for (const l of published ?? []) {
    if (l.creator !== me) continue;
    events.push({
      type: "listing",
      listingId: l.id,
      at: l.at ?? 0,
      amount: l.price.toString(),
      currency: cur(l.currency),
      txHash: l.txHash,
      counterparty: me,
    });
  }
  for (const l of purchased ?? []) {
    if (l.creator === me) {
      const share = l.amount - l.fee;
      // Buying your own listing is not a sale.
      if (l.actor !== me) sales++;
      earned[cur(l.currency)] += share;
      events.push({
        type: "sale",
        listingId: l.id,
        at: l.at ?? 0,
        amount: share.toString(),
        currency: cur(l.currency),
        txHash: l.txHash,
        counterparty: l.actor,
      });
    }
    if (l.actor === me) {
      events.push({
        type: "purchase",
        listingId: l.id,
        at: l.at ?? 0,
        amount: l.amount.toString(),
        currency: cur(l.currency),
        txHash: l.txHash,
        counterparty: l.creator,
      });
    }
  }
  for (const l of deployed ?? []) {
    if (l.creator !== me || l.amount === 0n) continue;
    const share = l.amount - l.fee;
    paidDeploys++;
    earned[cur(l.currency)] += share;
    events.push({
      type: "deploy-sale",
      listingId: l.id,
      at: l.at ?? 0,
      amount: share.toString(),
      currency: cur(l.currency),
      txHash: l.txHash,
      counterparty: l.actor,
    });
  }
  for (const l of tipped ?? []) {
    if (l.creator !== me) continue;
    tipsReceived++;
    tips[cur(l.currency)] += l.amount;
    events.push({
      type: "tip",
      listingId: l.id,
      at: l.at ?? 0,
      amount: l.amount.toString(),
      currency: cur(l.currency),
      txHash: l.txHash,
      counterparty: l.actor,
    });
  }

  const salesKnown = purchased !== null && deployed !== null;
  return {
    events: events.sort((a, b) => b.at - a.at).slice(0, maxEvents),
    earned: salesKnown ? str(earned) : null,
    tips: tipped !== null ? str(tips) : null,
    sales: purchased !== null ? sales : null,
    paidDeploys: deployed !== null ? paidDeploys : null,
    tipsReceived: tipped !== null ? tipsReceived : null,
    eventsAvailable:
      published !== null && purchased !== null && deployed !== null && tipped !== null,
  };
}
