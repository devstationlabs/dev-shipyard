// Checking a prize payout on chain before it is recorded: on the prize's own
// network, the transaction succeeded, was sent by the organiser recording it,
// was mined after the winners were published, and moved at least the prize to
// the winner, in QIE (a plain transfer) or QUSDC (a token Transfer event).
// A payout that cannot be checked is refused, so the page never says a
// winner was paid when they were not.
//
// The network, amount and currency come from the stored prize (model.ts
// Winner), never from the request. That one transaction backs only one prize
// across every event is enforced by the store (reservePayoutTx).

import { createPublicClient, decodeEventLog, parseAbiItem, type Hex } from "viem";
import { chainById } from "@/lib/active-chain";
import { rpcTransport } from "@/lib/chains";
import { qusdcAddress } from "@/lib/contracts";
import { withDeadline } from "@/lib/deadline";
import { toUnits, type Currency } from "./model";

const TRANSFER = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);
const DECIMALS = parseAbiItem("function decimals() view returns (uint8)");

export type PayoutCheck = { ok: true; blockTime: number } | { ok: false; message: string };

/** The reads a check needs; a viem public client, or a stand-in in tests. */
type PayoutClient = Pick<
  ReturnType<typeof createPublicClient>,
  "getTransaction" | "getTransactionReceipt" | "getBlock" | "readContract"
>;

export async function checkPayout(
  input: {
    chainId: number | null;
    txHash: Hex;
    payer: string;
    recipient: string;
    currency: Currency;
    /** Decimal string, as stored on the prize. */
    amount: string;
    /** Epoch ms: the payment must be mined at or after this. */
    notBefore: number;
  },
  client?: PayoutClient,
): Promise<PayoutCheck> {
  if (input.currency === "USDT") {
    return {
      ok: false,
      message: "USDT prizes are paid by QIE outside DevStation; nothing to record here.",
    };
  }
  const chain = input.chainId ? chainById(input.chainId) : null;
  if (!chain) return { ok: false, message: "Payouts are recorded on QIE Testnet or Mainnet." };
  client ??= createPublicClient({ chain, transport: rpcTransport(chain) });
  const read = <T>(p: Promise<T>) => withDeadline(p, 10_000, null).catch(() => null);
  const [tx, receipt] = await Promise.all([
    read(client.getTransaction({ hash: input.txHash })),
    read(client.getTransactionReceipt({ hash: input.txHash })),
  ]);
  if (!tx || !receipt)
    return {
      ok: false,
      message: `That transaction was not found on ${chain.name} (yet). Prizes are paid on the prize's network.`,
    };
  if (typeof tx.chainId === "number" && tx.chainId !== chain.id)
    return { ok: false, message: "That transaction was signed for a different network." };
  if (receipt.status !== "success")
    return { ok: false, message: "That transaction failed on chain." };
  if (tx.from.toLowerCase() !== input.payer.toLowerCase()) {
    return { ok: false, message: "That transaction was sent by a different wallet than yours." };
  }
  const block = await read(client.getBlock({ blockNumber: receipt.blockNumber }));
  if (!block)
    return { ok: false, message: "Could not read that block right now. Try again shortly." };
  const blockTime = Number(block.timestamp) * 1000;
  if (blockTime < input.notBefore)
    return {
      ok: false,
      message:
        "That transaction is from before the winners were published, so it is not this payout.",
    };
  const to = input.recipient.toLowerCase();

  if (input.currency === "QIE") {
    if (tx.to?.toLowerCase() !== to)
      return { ok: false, message: "That transaction did not pay the winner." };
    const want = toUnits(input.amount, 18);
    if (want === null) return { ok: false, message: "The prize has more decimals than QIE." };
    if (tx.value < want)
      return { ok: false, message: "That transaction paid less than the prize." };
    return { ok: true, blockTime };
  }

  // QUSDC
  const token = qusdcAddress(chain.id);
  if (!token) return { ok: false, message: "QUSDC is not available on this network." };
  const decimals = await read(
    client.readContract({ address: token, abi: [DECIMALS], functionName: "decimals" }),
  );
  if (decimals === null)
    return { ok: false, message: "Could not read QUSDC right now. Try again shortly." };
  const want = toUnits(input.amount, Number(decimals));
  if (want === null)
    return { ok: false, message: `The prize has more decimals than QUSDC (${decimals}).` };
  const paid = receipt.logs
    .filter((l) => l.address.toLowerCase() === token.toLowerCase())
    .map((l) => {
      try {
        return decodeEventLog({ abi: [TRANSFER], data: l.data, topics: l.topics });
      } catch {
        return null;
      }
    })
    .filter(
      (d) =>
        d &&
        d.args.from.toLowerCase() === input.payer.toLowerCase() &&
        d.args.to.toLowerCase() === to,
    )
    .reduce((sum, d) => sum + (d ? d.args.value : 0n), 0n);
  if (paid === 0n)
    return { ok: false, message: "That transaction did not move QUSDC to the winner." };
  if (paid < want) return { ok: false, message: "That transaction paid less than the prize." };
  return { ok: true, blockTime };
}
