import { createFileRoute } from "@tanstack/react-router";
import { verifyMessage } from "viem";
import { z } from "zod";
import { QIE_FAUCET_URL, qieTestnet } from "@/lib/chains";
import { claimFromQieFaucet } from "@/lib/sponsor/qie-faucet.server";
import { checkRateLimit, clientKeyFromRequest, refundRateLimit } from "@/lib/rateLimit.server";
import { refundQuota, takeQuota } from "@/lib/records/usage.server";
import { dripMessage } from "@/lib/sponsor/drip";
import { faucetClients, faucetConfig, testnetReader } from "@/lib/sponsor/faucet.server";
import { issuedAtProblem } from "@/lib/sponsor/request-auth";
import { getSponsorActivityLast24h } from "@/lib/sponsor/spend.server";
import { ledgerFor } from "@/lib/sponsor/ledger.server";

// Free test QIE when someone presses "Get test QIE", so they can deploy on
// QIE Testnet straight away: no faucet page, no extension, no sign-up.
//
// It sends from DevStation's own testnet wallet (lib/sponsor/faucet.server.ts)
// and, when that wallet is not set up, too low or over today's budget, asks
// QIE's own faucet instead (lib/sponsor/qie-faucet.server.ts). Test QIE has
// no market value, // but a free drip is still farmed if it is unguarded, so it is bounded the
// same way the mainnet gas sponsor is, in this order:
//   - a signature from the wallet being funded (proves control);
//   - in-memory per-wallet, per-IP and global limits (friction, per instance);
//   - today's shared quota (records/usage.server), which fails closed;
//   - nothing for a wallet that already holds enough test QIE;
//   - the send ledger (sponsor/ledger.server.ts): one drip per wallet per 24h
//     and a rolling 24h budget stopping at 90%, reserved atomically before
//     the send, so it holds across instances. The explorer's history is read
//     too and can only make the check stricter;
//   - QIE's faucet, when used instead, has its own small quota (one claim per
//     wallet per day, a low daily total), also failing closed.
//
// GET  → { configured, amountQie, faucetPage, faucetAddress, balanceQie }
//        faucetAddress and its balance are public on chain anyway; shown so
//        whoever tops the faucet up knows where to send test QIE.
// POST { address, signature, issuedAt }
//   → { ok: true, funded: boolean, confirmed: boolean, amountWei, txHash }
//       funded: test QIE was sent; confirmed: its receipt arrived while the
//       request waited (a slow block leaves it false: "sent", not "in your
//       wallet"). amountWei is what was sent: DevStation's drip, or what QIE's
//       faucet says it sent (2 test QIE when it does not say).
//   → { ok: false, reason, message }

const bodySchema = z.object({
  address: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
  issuedAt: z.number(),
});

const DAY_MS = 24 * 60 * 60 * 1000;
/** What DevStation's faucet keeps back for the send's own gas (QIE's gas is a
 *  few wei; this is generous). */
const FAUCET_GAS_RESERVE = 10n ** 16n; // 0.01 QIE
const PER_WALLET = 2;
const PER_IP = 5;
const GLOBAL_PER_HOUR = 120;

/** Sends are serialised per instance so two never race for one nonce; the
 *  ledger is what keeps instances from overspending. */
let sending: Promise<unknown> = Promise.resolve();
function serialised<T>(fn: () => Promise<T>): Promise<T> {
  const run = sending.then(fn, fn);
  sending = run.catch(() => {});
  return run;
}

function fail(reason: string, message: string, status: number) {
  return Response.json({ ok: false, reason, message }, { status });
}

const FAUCET_PAGE = QIE_FAUCET_URL;

export const Route = createFileRoute("/api/testnet-drip")({
  server: {
    handlers: {
      GET: async () => {
        const cfg = faucetConfig();
        const clients = faucetClients();
        const balance = clients
          ? await Promise.race([
              clients.publicClient.getBalance({ address: clients.address }),
              new Promise<null>((r) => setTimeout(() => r(null), 5_000)),
            ]).catch(() => null)
          : null;
        return Response.json({
          configured: cfg.privateKey !== null,
          amountQie: Number(cfg.dripWei) / 1e18,
          faucetPage: FAUCET_PAGE,
          faucetAddress: clients?.address ?? null,
          balanceQie: balance === null ? null : Number(balance) / 1e18,
        });
      },

      POST: async ({ request }) => {
        const parsed = bodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail("invalid_body", "Malformed request.", 400);
        const { address, signature, issuedAt } = parsed.data;
        const key = address.toLowerCase();

        // Cheapest checks first, and the signature before any RPC or limit.
        const timing = issuedAtProblem(issuedAt);
        if (timing) {
          return fail(
            "unauthorized",
            timing === "future"
              ? "Request timestamp is in the future. Check your system clock."
              : "This request expired. Try again.",
            401,
          );
        }
        const valid = await verifyMessage({
          address: address as `0x${string}`,
          message: dripMessage({ address, issuedAt }),
          signature: signature as `0x${string}`,
        }).catch(() => false);
        if (!valid) return fail("unauthorized", "Could not verify this wallet's signature.", 401);

        const clients = faucetClients();

        const ip = clientKeyFromRequest(request);
        const limits: Array<[string, number, number]> = [
          [`drip:wallet:${key}`, PER_WALLET, DAY_MS],
          [`drip:ip:${ip}`, PER_IP, DAY_MS],
          ["drip:global", GLOBAL_PER_HOUR, DAY_MS / 24],
        ];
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
          return fail(
            "rate_limited",
            `Too many requests for test QIE right now. Try later, or use ${FAUCET_PAGE}.`,
            429,
          );
        }
        // Today's count, shared by every instance (records/usage.server).
        const quota = await takeQuota("drip", { wallet: key, ip });
        if (!quota.ok) {
          refund();
          const down = quota.reason === "unavailable";
          return fail(down ? "unavailable" : "rate_limited", quota.message, down ? 503 : 429);
        }
        quotaTaken = quota.enforced;

        const cfg = faucetConfig();
        const publicClient = testnetReader();

        // QIE's own faucet, when DevStation's wallet cannot pay. The checks
        // above (signature, limits, quota) have already been passed.
        const viaQie = async (): Promise<Response> => {
          // Its own small quota: QIE's budget, asked from DevStation's IPs.
          const qieQuota = await takeQuota("qiefaucet", { wallet: key, ip });
          if (!qieQuota.ok) {
            refund();
            const down = qieQuota.reason === "unavailable";
            return fail(
              down ? "unavailable" : "rate_limited",
              `${qieQuota.message} You can also try ${FAUCET_PAGE}.`,
              down ? 503 : 429,
            );
          }
          const claim = await claimFromQieFaucet(address);
          if (!claim.ok) {
            if (qieQuota.enforced) void refundQuota("qiefaucet", { wallet: key, ip });
            refund();
            return fail(
              claim.limited ? "rate_limited" : "unavailable",
              `${claim.message} You can also try ${FAUCET_PAGE}.`,
              claim.limited ? 429 : 502,
            );
          }
          const receipt = await publicClient
            .waitForTransactionReceipt({ hash: claim.hash, timeout: 15_000 })
            .catch(() => null);
          return Response.json({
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
          return fail("unavailable", "QIE Testnet could not be reached. Try again shortly.", 502);
        }
        // Already has enough to deploy: nothing to send.
        if (balance >= cfg.dripWei / 2n) {
          return Response.json({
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
        const outcome = await serialised(async (): Promise<Response | `0x${string}` | "qie"> => {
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
              return fail(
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
        if (outcome instanceof Response) return outcome;
        if (outcome === "qie") return viaQie();
        // Briefly, so the wallet usually shows its balance when the page says
        // it is there; a slow block is reported as sent, not as arrived.
        const receipt = await publicClient
          .waitForTransactionReceipt({ hash: outcome, timeout: 15_000 })
          .catch(() => null);
        return Response.json({
          ok: true,
          funded: true,
          confirmed: receipt?.status === "success",
          amountWei: cfg.dripWei.toString(),
          txHash: outcome,
        });
      },
    },
  },
});
