import { createFileRoute } from "@tanstack/react-router";
import { encodeDeployData, parseEther, type Abi } from "viem";
import { z } from "zod";
import { qieMainnet } from "@/lib/chains";
import { ONCHAIN_WRITE_GAS } from "@/lib/contracts";
import { sponsorClients, sponsorConfig, isSponsorConfigured } from "@/lib/sponsor/wallet.server";
import { getSponsorActivityLast24h } from "@/lib/sponsor/spend.server";
import { paddedTopupCost, isSponsorEligibleChain } from "@/lib/sponsor/pricing";
import { topupMessage, issuedAtProblem } from "@/lib/sponsor/request-auth";
import { checkRateLimit, clientKeyFromRequest } from "@/lib/rateLimit.server";
import { refundQuota, takeQuota } from "@/lib/records/usage.server";
import { grantedOwner } from "@/lib/accounts.server";
import { ledgerFor, takeHistorySlot } from "@/lib/sponsor/ledger.server";
import { broadcast } from "@/lib/sponsor/broadcast";
import {
  liveEligibilityChecks,
  NOT_ELIGIBLE_MESSAGE,
  sponsorEligibility,
} from "@/lib/sponsor/eligibility.server";
import { boundedDeployGas, MAX_INITCODE_BYTES } from "@/lib/sponsor/pricing";
import { verifyMessage } from "viem";

// Gas top-up for a deploy on QIE mainnet (see isSponsorEligibleChain). The
// sponsor wallet (configured server-side via SPONSOR_PRIVATE_KEY) sends the
// REQUESTER'S OWN
// wallet just enough native gas token to cover the deploy plus the registry
// writes that follow it: it never broadcasts the deploy itself. The
// requester's wallet signs and sends everything (the CREATE,
// ProjectRegistry.recordDeployment, ContractLabelRegistry.submitLabel), so
// it's genuinely the deployer of record everywhere: no ownership caveats,
// no special-cased "who owns this" logic anywhere in the client.
//
// Once the native token lands in the requester's wallet nothing forces it to
// be spent on the deploy, so this is closer to a faucet than a gas payer.
// What bounds it, in the order it is checked:
//   - a signed-in DevStation session (the grant cookie from /api/access) for
//     the same wallet, and a signature from the wallet being funded;
//   - in-memory per-wallet, per-IP (from the platform's own client-IP header;
//     an IPv6 /64 counts as one) and global limits: friction, per instance;
//   - the wallet has history: a transaction on QIE Mainnet or Testnet, or a
//     verified account linked (sponsor/eligibility.server.ts, which explains
//     why first-time onboarding through the testnet drip is unaffected);
//   - a ceiling on the code's size, and a gas figure the SERVER computes from
//     that size (boundedDeployGas): the requester's estimate counts only when
//     it is lower, so attacker-supplied bytecode cannot size its own payout;
//   - a per-account allowance over 30 days, shared by every instance;
//   - the send ledger (sponsor/ledger.server.ts): one top-up per wallet per
//     24h and the rolling 24h budget, cut off at 90%, reserved atomically
//     before anything is sent. The explorer's history is read too and can
//     only make the check stricter;
//   - today's shared quota (records/usage.server), which fails closed.
//
// POST { chainId, requesterAddress, abi, bytecode, args }
//   → { ok: true, toppedUp: boolean, amountWei: string, txHash: string|null }
//   → { ok: true, toppedUp: false, pending: true, amountWei, txHash, message }
//       when the top-up went out (or may have) but has no receipt yet
//   → { ok: false, reason: "not_configured"|"wrong_chain"|"invalid_body"
//                          |"unauthorized"|"rate_limited"
//                          |"budget_exhausted"|"topup_failed"|"too_large"
//                          |"no_grant"|"wrong_wallet"|"unavailable"
//                          |"not_eligible",
//       message }
// GET ?chainId=<id> → { configured, dailyBudgetQie, chainId } for that
//        specific chain, so the client can decide whether to show the
//        sponsored-deploy option for whatever network is currently active.

const bodySchema = z.object({
  chainId: z.number(),
  requesterAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  abi: z.array(z.unknown()).min(1),
  // EIP-3860's ceiling on creation code: nothing larger can deploy anyway.
  bytecode: z
    .string()
    .regex(/^0x[0-9a-fA-F]+$/)
    .max(2 + MAX_INITCODE_BYTES * 2),
  args: z.array(z.unknown()).default([]),
  // Proof the caller controls requesterAddress. See sponsor/request-auth.ts -
  // without it this endpoint funds any address anyone names.
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
  issuedAt: z.number(),
});

// This endpoint spends real mainnet funds, so it is limited far more tightly
// than the AI proxy. Per-wallet is the meaningful one (an attacker can rotate
// IPs more cheaply than they can produce signatures from distinct wallets);
// per-IP blunts trivially-scripted abuse; the global cap bounds the blast
// radius of a distributed attempt within a window. The rolling 24h on-chain
// budget remains the final backstop.
const TOPUP_PER_WALLET_LIMIT = 3;
const TOPUP_PER_IP_LIMIT = 5;
const TOPUP_GLOBAL_LIMIT = 40;
const TOPUP_WINDOW_MS = 60 * 60 * 1000;
// How long a request waits for its top-up's receipt (QIE makes a block every
// few seconds) before answering "pending": well inside the hosting's 30 s.
const RECEIPT_TIMEOUT_MS = 15_000;
/** A deploy larger than this is not sponsored. Real contracts from the
 *  templates and the agent are well under it; a constructor written to burn
 *  a block's gas, which is how the payout used to be inflated, is not. */
const MAX_SPONSORED_DEPLOY_GAS = 6_000_000n;
/** No single top-up may exceed this share of the daily budget. */
const MAX_TOPUP_SHARE_OF_BUDGET = 20n;
/** Sponsored deploys per account over 30 days. */
const ACCOUNT_LIMIT = { max: 5, windowMs: 30 * 24 * 60 * 60 * 1000 };

/** Sends are serialised per instance so two requests never race for one
 *  nonce; the ledger, not this, is what keeps instances from overspending. */
let sending: Promise<unknown> = Promise.resolve();
function serialised<T>(fn: () => Promise<T>): Promise<T> {
  const run = sending.then(fn, fn);
  sending = run.catch(() => {});
  return run;
}

function fail(reason: string, message: string, status: number) {
  return Response.json({ ok: false, reason, message }, { status });
}

/** Errors from the RPC or the wallet are logged here, never sent: they can
 *  name internal endpoints and carry provider detail. */
function upstreamFailure(context: string, err: unknown, message: string) {
  console.error(`[devstation] sponsor-topup ${context}:`, err);
  return fail("topup_failed", message, 502);
}

// The client JSON-stringifies bigint constructor args (a uint256 initial
// supply, say) as decimal strings, since JSON has no bigint type: this
// converts them back using the constructor's own ABI type info so gas
// estimation sees correctly-typed values. Handles plain numeric types and
// one level of array nesting (uint256[] etc.), which covers every
// constructor arg shape DevStation's templates and AI agent actually produce.
function coerceArg(type: string | undefined, value: unknown): unknown {
  if (!type) return value;
  if (type.endsWith("[]")) {
    const inner = type.slice(0, -2);
    return Array.isArray(value) ? value.map((el) => coerceArg(inner, el)) : value;
  }
  if (/^u?int\d*$/.test(type) && (typeof value === "string" || typeof value === "number")) {
    try {
      return BigInt(value);
    } catch {
      return value;
    }
  }
  return value;
}

function coerceConstructorArgs(abi: Abi, args: unknown[]): unknown[] {
  const ctor = abi.find(
    (e): e is Extract<Abi[number], { type: "constructor" }> => e.type === "constructor",
  );
  const inputs = ctor?.inputs ?? [];
  return args.map((v, i) => coerceArg(inputs[i]?.type, v));
}

export const Route = createFileRoute("/api/sponsor-topup")({
  server: {
    handlers: {
      GET: ({ request }) => {
        const url = new URL(request.url);
        const chainId = Number(url.searchParams.get("chainId")) || qieMainnet.id;
        const cfg = sponsorConfig(chainId);
        return Response.json({
          configured: isSponsorEligibleChain(chainId) && isSponsorConfigured(chainId),
          dailyBudgetQie: cfg.dailyBudgetNative,
          chainId,
        });
      },

      POST: async ({ request }) => {
        const raw = await request.json().catch(() => null);
        const parsed = bodySchema.safeParse(raw);
        if (!parsed.success) {
          return fail("invalid_body", "Malformed sponsor-topup request.", 400);
        }
        const { chainId, requesterAddress, abi, bytecode, signature, issuedAt } = parsed.data;
        const requesterKey = requesterAddress.toLowerCase();

        // A signed-in session for this same wallet. Fresh wallets cost
        // nothing, so the session is not identity either, but it is one more
        // signature-backed step per wallet and ties the top-up to the account
        // whose 30-day allowance it uses.
        const owner = await grantedOwner(request);
        if (!owner) {
          return fail("no_grant", "Sign in with this wallet to use gas sponsorship.", 401);
        }
        if (owner.toLowerCase() !== requesterKey) {
          return fail(
            "wrong_wallet",
            "The wallet deploying is not the wallet you are signed in with. Sign in again with it.",
            403,
          );
        }

        // --- Authorisation, before any RPC work or spending -----------------
        // Reject a stale or future-dated request first (cheapest check), then
        // verify the signature actually recovers to the address we would be
        // funding. Both must pass before the wallet is touched.
        const timeProblem = issuedAtProblem(issuedAt);
        if (timeProblem) {
          return fail(
            "unauthorized",
            timeProblem === "future"
              ? "Request timestamp is in the future. Check your system clock."
              : "This top-up request has expired. Try the deploy again.",
            401,
          );
        }

        // viem's pure verifyMessage recovers an EOA signature with no RPC call.
        // That is deliberate: it runs BEFORE the rate-limit check, so it must
        // stay cheap and must not let an unauthenticated caller drive RPC
        // traffic. The trade-off is that it does not support smart-contract
        // wallets (ERC-1271): fine today, because every configured connector
        // (injected, metaMask, the in-app burner) is an EOA. If a
        // contract-wallet connector is ever added, switch to
        // publicClient.verifyMessage and move this AFTER the rate-limit check.
        let signatureValid = false;
        try {
          signatureValid = await verifyMessage({
            address: requesterAddress as `0x${string}`,
            message: topupMessage({ address: requesterAddress, chainId, issuedAt }),
            signature: signature as `0x${string}`,
          });
        } catch {
          signatureValid = false;
        }
        if (!signatureValid) {
          return fail(
            "unauthorized",
            "Could not verify that you control this wallet. Reconnect and try again.",
            401,
          );
        }

        // --- Abuse limits ----------------------------------------------------
        const ip = clientKeyFromRequest(request);
        if (
          !checkRateLimit(
            `topup:wallet:${requesterKey}`,
            TOPUP_PER_WALLET_LIMIT,
            TOPUP_WINDOW_MS,
          ) ||
          !checkRateLimit(`topup:ip:${ip}`, TOPUP_PER_IP_LIMIT, TOPUP_WINDOW_MS) ||
          !checkRateLimit("topup:global", TOPUP_GLOBAL_LIMIT, TOPUP_WINDOW_MS)
        ) {
          return fail(
            "rate_limited",
            "Too many gas top-up requests. Wait a little, or deploy with your own gas.",
            429,
          );
        }

        // Only chains in the eligible-chains table (mainnets with a
        // configured sponsor wallet) are ever reachable here: chainId
        // picks which sponsor wallet/RPC client is used, via
        // sponsorClients(chainId).
        if (!isSponsorEligibleChain(chainId)) {
          return fail("wrong_chain", "Sponsored deploys are only available on QIE mainnet.", 400);
        }
        if (!isSponsorConfigured(chainId)) {
          return fail(
            "not_configured",
            "Gas sponsorship is not configured for this chain on this deployment.",
            501,
          );
        }

        const args = coerceConstructorArgs(abi as Abi, parsed.data.args);

        const clients = sponsorClients(chainId);
        if (!clients) {
          return fail(
            "not_configured",
            "Gas sponsorship is not configured for this chain on this deployment.",
            501,
          );
        }
        const { publicClient, walletClient, chain } = clients;
        const cfg = sponsorConfig(chainId);
        const requester = requesterAddress as `0x${string}`;

        // A wallet with no history and no verified account is not sponsored
        // (sponsor/eligibility.server.ts): fresh wallets are free to make.
        const eligible = await sponsorEligibility(requester, liveEligibilityChecks(publicClient));
        if (!eligible.ok) {
          return eligible.reason === "unavailable"
            ? fail(
                "unavailable",
                "Gas sponsorship cannot check this wallet right now. Try again shortly, or deploy with your own gas.",
                503,
              )
            : fail("not_eligible", NOT_ELIGIBLE_MESSAGE, 403);
        }

        let deployData: `0x${string}`;
        try {
          deployData = encodeDeployData({
            abi: abi as Abi,
            bytecode: bytecode as `0x${string}`,
            args: args as readonly unknown[],
          });
        } catch {
          return fail("invalid_body", "Could not encode constructor arguments.", 400);
        }

        // Estimate as the REQUESTER, since they're the one who will actually
        // broadcast the deploy. Padding math (and why it's this generous)
        // lives in paddedTopupCost: shared with the client-side checks that
        // decide whether to offer sponsorship at all. Add headroom for the
        // two registry writes (ProjectRegistry + ContractLabelRegistry) that
        // follow the deploy from the same wallet, each pinned to
        // ONCHAIN_WRITE_GAS, so a top-up covers the whole flow in one shot.
        let gasEstimate: bigint;
        let gasPrice: bigint;
        let currentBalance: bigint;
        try {
          [gasEstimate, gasPrice, currentBalance] = await Promise.all([
            publicClient.estimateGas({ account: requester, data: deployData }),
            publicClient.getGasPrice(),
            publicClient.getBalance({ address: requester }),
          ]);
        } catch (err) {
          return upstreamFailure(
            "estimate",
            err,
            "Could not estimate this deploy's gas on QIE. Check the contract compiles and its constructor arguments, then try again.",
          );
        }
        if (gasEstimate > MAX_SPONSORED_DEPLOY_GAS) {
          return fail(
            "too_large",
            "This deploy is too large to sponsor. Deploy it with your own gas.",
            400,
          );
        }
        // The server's own ceiling for code of this size; the estimate counts
        // only when it is lower.
        const initcodeBytes = (deployData.length - 2) / 2;
        if (initcodeBytes > MAX_INITCODE_BYTES + 4_096) {
          return fail("too_large", "This deploy is too large to sponsor.", 400);
        }
        const bound = boundedDeployGas(initcodeBytes);
        const sponsoredGas = gasEstimate < bound ? gasEstimate : bound;
        const neededWei = paddedTopupCost(sponsoredGas, gasPrice, 2n * ONCHAIN_WRITE_GAS);
        const shortfall = neededWei > currentBalance ? neededWei - currentBalance : 0n;

        if (shortfall === 0n) {
          return Response.json({ ok: true, toppedUp: false, amountWei: "0", txHash: null });
        }

        const fullBudgetWei = parseEther(String(cfg.dailyBudgetNative));
        if (shortfall > fullBudgetWei / MAX_TOPUP_SHARE_OF_BUDGET) {
          return fail(
            "too_large",
            "This deploy needs more gas than a single sponsored top-up covers. Deploy it with your own gas.",
            400,
          );
        }
        const budgetWei = (fullBudgetWei * 9n) / 10n;
        const ledger = ledgerFor(chainId, clients.address);

        return serialised(async () => {
          // Second reading: the explorer. It can only make the check
          // stricter; when it cannot answer, the ledger alone decides (it is
          // atomic and sees every send DevStation makes).
          let floorSpentWei = 0n;
          let otherRecipients = new Set<string>();
          try {
            const seen = await getSponsorActivityLast24h(chainId, clients.address);
            floorSpentWei = seen.spentWei;
            otherRecipients = seen.recipients;
          } catch (err) {
            console.warn("[devstation] sponsor explorer check skipped:", err);
          }
          if (otherRecipients.has(requesterKey)) {
            return fail(
              "rate_limited",
              "This wallet already received a gas top-up in the last 24 hours. Deploy with your own gas, or try again tomorrow.",
              429,
            );
          }

          const slot = await takeHistorySlot("sponsor", chainId, requesterKey, ACCOUNT_LIMIT);
          if (!slot.ok) {
            return slot.reason === "limit"
              ? fail(
                  "rate_limited",
                  "This wallet has used its sponsored deploys for this month. Deploy with your own gas.",
                  429,
                )
              : fail(
                  "unavailable",
                  "Gas sponsorship cannot check its limits right now. Try again shortly, or deploy with your own gas.",
                  503,
                );
          }

          const reserved = await ledger.reserve({
            to: requesterKey,
            wei: shortfall,
            budgetWei,
            floorSpentWei,
            otherRecipients,
          });
          if (!reserved.ok) {
            await slot.release();
            if (reserved.reason === "recipient") {
              return fail(
                "rate_limited",
                "This wallet already received a gas top-up in the last 24 hours. Deploy with your own gas, or try again tomorrow.",
                429,
              );
            }
            if (reserved.reason === "unavailable") {
              return fail(
                "unavailable",
                "Gas sponsorship cannot check today's budget right now. Try again shortly, or deploy with your own gas.",
                503,
              );
            }
            return fail(
              "budget_exhausted",
              "Today's gas-sponsorship budget is used up. Deploy with your own wallet, or try again later.",
              429,
            );
          }

          // Today's count, shared by every instance (records/usage.server).
          const who = { wallet: requesterKey, ip };
          const quota = await takeQuota("sponsor", who);
          if (!quota.ok) {
            await Promise.all([ledger.release(reserved.id), slot.release()]);
            const down = quota.reason === "unavailable";
            return fail(down ? "unavailable" : "rate_limited", quota.message, down ? 503 : 429);
          }

          // Signed first, so the hash is known before anything is sent: a
          // send that errors is only given back when the node refused it
          // (sponsor/broadcast.ts), never when the connection merely dropped.
          const sent = await broadcast({
            sign: async () => {
              const request = await walletClient.prepareTransactionRequest({
                account: walletClient.account!,
                chain,
                to: requester,
                value: shortfall,
              });
              return walletClient.signTransaction(request);
            },
            sendRaw: (serializedTransaction) =>
              walletClient.sendRawTransaction({ serializedTransaction }),
            seen: async (h) => !!(await publicClient.getTransaction({ hash: h }).catch(() => null)),
          });
          if (sent.status === "not_sent") {
            await Promise.all([
              ledger.release(reserved.id),
              slot.release(),
              refundQuota("sponsor", who),
            ]);
            return upstreamFailure(
              "send",
              sent.error,
              "The gas top-up could not be sent. Try again shortly.",
            );
          }
          if (sent.status === "unknown") {
            console.warn("[devstation] sponsor top-up send unclear, waiting:", sent.error);
          }
          const hash = sent.hash;
          // Sent, or possibly sent: it stays reserved against the budget, with
          // its hash, until the receipt says how it went.
          await ledger.pending(reserved.id, hash);
          const receipt = await publicClient
            .waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS })
            .catch((err) => {
              console.warn("[devstation] sponsor top-up receipt wait failed:", err);
              return null;
            });
          if (receipt?.status === "success") {
            await ledger.confirm(reserved.id, hash);
            return Response.json({
              ok: true,
              toppedUp: true,
              amountWei: shortfall.toString(),
              txHash: hash,
            });
          }
          if (receipt) {
            // Mined but failed: the gas was spent, so it still counts.
            await ledger.confirm(reserved.id, hash);
            return Response.json(
              {
                ok: false,
                reason: "topup_failed",
                message: `The gas top-up transaction failed on chain (${hash}). Deploy with your own gas.`,
                txHash: hash,
              },
              { status: 502 },
            );
          }
          return Response.json({
            ok: true,
            toppedUp: false,
            pending: true,
            amountWei: shortfall.toString(),
            txHash: hash,
            message: `The gas top-up (${hash}) is sent but not confirmed yet. Wait a moment, then deploy again.`,
          });
        });
      },
    },
  },
});
