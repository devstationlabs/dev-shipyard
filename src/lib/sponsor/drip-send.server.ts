import { QIE_FAUCET_URL, qieTestnet } from "@/lib/chains";
import { claimFromQieFaucet } from "@/lib/sponsor/qie-faucet.server";
import { checkRateLimit, refundRateLimit } from "@/lib/rateLimit.server";
import { refundQuota, takeQuota } from "@/lib/records/usage.server";
import { faucetClients, faucetConfig, testnetReader } from "@/lib/sponsor/faucet.server";
import { getSponsorActivityLast24h } from "@/lib/sponsor/spend.server";
import { ledgerFor } from "@/lib/sponsor/ledger.server";

// Sending free test QIE to one address: the part of the testnet drip that
// comes after "who is asking" has been settled. Shared by the "Get test QIE"
// button (routes/api.testnet-drip.ts, which first checks the wallet's own
// signature) and the Coding Agent's deployer wallet (routes/api.agent.fund.ts,
// which first checks the turn's pass), so both spend under the same limits,
// quota, ledger and fallback to QIE's own faucet.

export type DripOutcome =
  | {
      ok: true;
      /** Test QIE was sent (false: the address already had enough). */
      funded: boolean;
      /** Its receipt arrived while the request waited. */
      confirmed: boolean;
      amountWei: string;
      txHash: string | null;
      source?: "qie";
    }
  | { ok: false; reason: string; message: string; status: number };

export interface DripRequester {
  /** In-memory limits to take, in order: [key, count, window ms]. */
  limits: Array<[string, number, number]>;
  /** Who is asking, for today's shared quota (an IP, or an account). */
  ip: string;
}

/** What DevStation's faucet keeps back for the send's own gas (QIE's gas is a
 *  few wei; this is generous). */
const FAUCET_GAS_RESERVE = 10n ** 16n; // 0.01 QIE

/** Sends are serialised per instance so two never race for one nonce; the
 *  ledger is what keeps instances from overspending. */
let sending: Promise<unknown> = Promise.resolve();
function serialised<T>(fn: () => Promise<T>): Promise<T> {
  const run = sending.then(fn, fn);
  sending = run.catch(() => {});
  return run;
}

const failed = (reason: string, message: string, status: number): DripOutcome => ({
  ok: false,
  reason,
  message,
  status,
});
const done = (outcome: Extract<DripOutcome, { ok: true }>): DripOutcome => outcome;

/** Send test QIE to `address`, or say why not. The caller has already proved
 *  who is asking; this applies every limit after that. */
export async function dripTestQie(address: string, who: DripRequester): Promise<DripOutcome> {
  const clients = faucetClients();

  const key = address.toLowerCase();
  const { limits, ip } = who;
  const taken: string[] = [];
  let allowed = true;
  for (const [k, limit, windowMs] of limits) {
    if (!checkRateLimit(k, limit, windowMs)) {
      allowed = false;
      break;
    }
    taken.push(k);
  }
  // A failure on DevStation's side (network, explorer, send) gives the
  // allowance back: nobody should lose a day's test QIE to an outage.
  let quotaTaken = false;
  const refund = () => {
    taken.forEach((k) => refundRateLimit(k));
    if (quotaTaken) void refundQuota("drip", { wallet: key, ip });
  };
  if (!allowed) {
    refund();
    return failed(
      "rate_limited",
      `Too many requests for test QIE right now. Try later, or use ${QIE_FAUCET_URL}.`,
      429,
    );
  }
  // Today's count, shared by every instance (records/usage.server).
  const quota = await takeQuota("drip", { wallet: key, ip });
  if (!quota.ok) {
    refund();
    const down = quota.reason === "unavailable";
    return failed(down ? "unavailable" : "rate_limited", quota.message, down ? 503 : 429);
  }
  quotaTaken = quota.enforced;

  const cfg = faucetConfig();
  const publicClient = testnetReader();

  // QIE's own faucet, when DevStation's wallet cannot pay. The checks
  // above (signature, limits, quota) have already been passed.
  const viaQie = async (): Promise<DripOutcome> => {
    // Its own small quota: QIE's budget, asked from DevStation's IPs.
    const qieQuota = await takeQuota("qiefaucet", { wallet: key, ip });
    if (!qieQuota.ok) {
      refund();
      const down = qieQuota.reason === "unavailable";
      return failed(
        down ? "unavailable" : "rate_limited",
        `${qieQuota.message} You can also try ${QIE_FAUCET_URL}.`,
        down ? 503 : 429,
      );
    }
    const claim = await claimFromQieFaucet(address);
    if (!claim.ok) {
      if (qieQuota.enforced) void refundQuota("qiefaucet", { wallet: key, ip });
      refund();
      return failed(
        claim.limited ? "rate_limited" : "unavailable",
        `${claim.message} You can also try ${QIE_FAUCET_URL}.`,
        claim.limited ? 429 : 502,
      );
    }
    const receipt = await publicClient
      .waitForTransactionReceipt({ hash: claim.hash, timeout: 15_000 })
      .catch(() => null);
    return done({
      ok: true,
      funded: true,
      confirmed: receipt?.status === "success",
      amountWei: claim.amountWei.toString(),
      txHash: claim.hash,
      source: "qie",
    });
  };

  let balance: bigint;
  try {
    balance = await publicClient.getBalance({ address: address as `0x${string}` });
  } catch {
    refund();
    return failed("unavailable", "QIE Testnet could not be reached. Try again shortly.", 502);
  }
  // Already has enough to deploy: nothing to send.
  if (balance >= cfg.dripWei / 2n) {
    return done({
      ok: true,
      funded: false,
      confirmed: false,
      amountWei: "0",
      txHash: null,
    });
  }

  if (!clients) return viaQie();
  const { walletClient } = clients;
  // DevStation's wallet must cover the drip and its gas.
  const own = await publicClient.getBalance({ address: clients.address }).catch(() => null);
  if (own !== null && own < cfg.dripWei + FAUCET_GAS_RESERVE) return viaQie();

  // Only the decision and the send are serialised (so two requests
  // cannot both pass the budget or both use one nonce); waiting for the
  // block happens after, so one slow block does not queue everyone.
  const ledger = ledgerFor(qieTestnet.id, clients.address);
  const outcome = await serialised(async (): Promise<DripOutcome | `0x${string}` | "qie"> => {
    // The explorer, as a second reading: it can only make the check
    // stricter. The ledger decides.
    let floorSpentWei = 0n;
    let otherRecipients = new Set<string>();
    try {
      const seen = await getSponsorActivityLast24h(qieTestnet.id, clients.address);
      floorSpentWei = seen.spentWei;
      otherRecipients = seen.recipients;
    } catch (err) {
      console.warn("[devstation] drip explorer check skipped:", err);
    }
    const reserved = await ledger.reserve({
      to: key,
      wei: cfg.dripWei,
      budgetWei: (cfg.dailyBudgetWei * 9n) / 10n,
      floorSpentWei,
      otherRecipients,
    });
    if (!reserved.ok) {
      if (reserved.reason === "recipient") {
        refund();
        return failed(
          "rate_limited",
          "This wallet already received test QIE today. Try again tomorrow.",
          429,
        );
      }
      // Over DevStation's budget, or its ledger cannot be read: QIE's
      // faucet instead (which has its own quota, failing closed).
      return "qie";
    }
    try {
      const hash = await walletClient.sendTransaction({
        account: walletClient.account!,
        chain: qieTestnet,
        to: address as `0x${string}`,
        value: cfg.dripWei,
      });
      await ledger.confirm(reserved.id, hash);
      return hash;
    } catch (err) {
      // DevStation's send failed (empty wallet, nonce, RPC): nothing was
      // broadcast, so the reservation goes back; QIE's faucet instead.
      console.warn("[devstation] drip send failed:", err);
      await ledger.release(reserved.id);
      return "qie";
    }
  });
  if (typeof outcome === "object") return outcome;
  if (outcome === "qie") return viaQie();
  // Briefly, so the wallet usually shows its balance when the page says
  // it is there; a slow block is reported as sent, not as arrived.
  const receipt = await publicClient
    .waitForTransactionReceipt({ hash: outcome, timeout: 15_000 })
    .catch(() => null);
  return done({
    ok: true,
    funded: true,
    confirmed: receipt?.status === "success",
    amountWei: cfg.dripWei.toString(),
    txHash: outcome,
  });
}
