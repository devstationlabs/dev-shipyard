import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { refuseNonMember } from "@/lib/access/members.server";
import { QIE_FAUCET_URL, qieTestnet } from "@/lib/chains";
import { passFromRequest } from "@/lib/db/turn-token.server";
import { dripTestQie } from "@/lib/sponsor/drip-send.server";

// Test QIE for a project's deployer wallet, so the Coding Agent can go from
// an idea to a deployed contract without the person funding anything by hand.
//
// The agent's machine asks here when it makes (or reuses) the workspace's
// deployer wallet (lib/agent/orchestrator.ts, create_wallet). It shows the
// turn's pass, sealed by this server, so only a running turn of a signed-in
// account can ask, and the send is charged to that account's limits. After
// that it is the same drip as the "Get test QIE" button
// (lib/sponsor/drip-send.server.ts): one drip per wallet per day, today's
// shared quota, the sending ledger's budget, and QIE's own faucet when
// DevStation's faucet cannot pay. Testnet only: nothing here touches mainnet.
//
// POST { address }  (Authorization: Bearer <turn pass>)
//   → { ok: true, funded, confirmed, amountQie, txHash, explorer }
//   → { ok: false, reason, message }

const bodySchema = z.object({ address: z.string().regex(/^0x[a-fA-F0-9]{40}$/) });

const DAY_MS = 24 * 60 * 60 * 1000;
/** Deployer wallets one account can have funded in a day. */
const PER_ACCOUNT = 3;
const PER_WALLET = 2;
const GLOBAL_PER_HOUR = 120;

function fail(reason: string, message: string, status: number) {
  return Response.json({ ok: false, reason, message }, { status });
}

export const Route = createFileRoute("/api/agent/fund")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const pass = passFromRequest(request);
        if (!pass) return fail("expired", "This turn's pass is missing or has expired.", 401);
        if (await refuseNonMember(pass.owner)) {
          return fail("expired", "This account can no longer use the agent.", 401);
        }
        const parsed = bodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return fail("invalid_body", "Give the wallet's address.", 400);
        const { address } = parsed.data;
        const key = address.toLowerCase();
        const owner = pass.owner.toLowerCase();

        const result = await dripTestQie(address, {
          ip: `agent:${owner}`,
          limits: [
            [`drip:agent:${owner}`, PER_ACCOUNT, DAY_MS],
            [`drip:wallet:${key}`, PER_WALLET, DAY_MS],
            ["drip:global", GLOBAL_PER_HOUR, DAY_MS / 24],
          ],
        });
        if (!result.ok) {
          const faucet = result.message.includes(QIE_FAUCET_URL)
            ? ""
            : ` The person can also fund ${address} from ${QIE_FAUCET_URL}.`;
          return fail(result.reason, `${result.message}${faucet}`, result.status);
        }
        const explorer = qieTestnet.blockExplorers.default.url;
        return Response.json({
          ok: true,
          funded: result.funded,
          confirmed: result.confirmed,
          amountQie: Number(BigInt(result.amountWei)) / 1e18,
          txHash: result.txHash,
          explorer: result.txHash ? `${explorer}/tx/${result.txHash}` : null,
        });
      },
    },
  },
});
