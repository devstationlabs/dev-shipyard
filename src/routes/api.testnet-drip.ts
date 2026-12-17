import { createFileRoute } from "@tanstack/react-router";
import { verifyMessage } from "viem";
import { z } from "zod";
import { QIE_FAUCET_URL } from "@/lib/chains";
import { clientKeyFromRequest } from "@/lib/rateLimit.server";
import { dripMessage } from "@/lib/sponsor/drip";
import { dripTestQie } from "@/lib/sponsor/drip-send.server";
import { faucetClients, faucetConfig } from "@/lib/sponsor/faucet.server";
import { issuedAtProblem } from "@/lib/sponsor/request-auth";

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
const PER_WALLET = 2;
const PER_IP = 5;
const GLOBAL_PER_HOUR = 120;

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
        const ip = clientKeyFromRequest(request);
        const valid = await verifyMessage({
          address: address as `0x${string}`,
          message: dripMessage({ address, issuedAt }),
          signature: signature as `0x${string}`,
        }).catch(() => false);
        if (!valid) return fail("unauthorized", "Could not verify this wallet's signature.", 401);

        const result = await dripTestQie(address, {
          ip,
          limits: [
            [`drip:wallet:${key}`, PER_WALLET, DAY_MS],
            [`drip:ip:${ip}`, PER_IP, DAY_MS],
            ["drip:global", GLOBAL_PER_HOUR, DAY_MS / 24],
          ],
        });
        if (!result.ok) return fail(result.reason, result.message, result.status);
        return Response.json(result);
      },
    },
  },
});
