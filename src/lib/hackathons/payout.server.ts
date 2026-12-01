// Checking a prize payout on chain before it is recorded: the transaction
// succeeded, was sent by the organiser recording it, and moved the prize to
// the winner, in QIE (a plain transfer) or QUSDC (a token Transfer event).
// A payout that cannot be checked is refused, so the page never says a
// winner was paid when they were not.

import { createPublicClient, decodeEventLog, parseAbiItem, type Hex } from "viem";
import { chainById } from "@/lib/active-chain";
import { rpcTransport } from "@/lib/chains";
import { qusdcAddress } from "@/lib/contracts";
import { withDeadline } from "@/lib/deadline";
import type { Currency } from "./model";

const TRANSFER = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);
const DECIMALS = parseAbiItem("function decimals() view returns (uint8)");

export type PayoutCheck = { ok: true } | { ok: false; message: string };

export async function checkPayout(input: {
  chainId: number;
  txHash: Hex;
  payer: string;
  recipient: string;
  currency: Currency;
  amount: number;
}): Promise<PayoutCheck> {
  const chain = chainById(input.chainId);
  if (!chain) return { ok: false, message: "Payouts are recorded on QIE Testnet or Mainnet." };
  if (input.currency === "USDT") {
    return {
      ok: false,
      message: "USDT prizes are paid by QIE outside DevStation; nothing to record here.",
    };
  }
  const client = createPublicClient({ chain, transport: rpcTransport(chain) });
  const read = <T>(p: Promise<T>) => withDeadline(p, 10_000, null).catch(() => null);
  const [tx, receipt] = await Promise.all([
    read(client.getTransaction({ hash: input.txHash })),
    read(client.getTransactionReceipt({ hash: input.txHash })),
  ]);
  if (!tx || !receipt)
    return { ok: false, message: "That transaction was not found on this network (yet)." };
  if (receipt.status !== "success")
    return { ok: false, message: "That transaction failed on chain." };
  if (tx.from.toLowerCase() !== input.payer.toLowerCase()) {
    return { ok: false, message: "That transaction was sent by a different wallet than yours." };
  }
  const to = input.recipient.toLowerCase();

  if (input.currency === "QIE") {
    if (tx.to?.toLowerCase() !== to)
      return { ok: false, message: "That transaction did not pay the winner." };
    const want = BigInt(Math.round(input.amount * 1e6)) * 10n ** 12n;
    if (tx.value < want)
      return { ok: false, message: "That transaction paid less than the prize." };
    return { ok: true };
  }

  // QUSDC
  const token = qusdcAddress(input.chainId);
  if (!token) return { ok: false, message: "QUSDC is not available on this network." };
  const decimals = await read(
    client.readContract({ address: token, abi: [DECIMALS], functionName: "decimals" }),
  );
  if (decimals === null)
    return { ok: false, message: "Could not read QUSDC right now. Try again shortly." };
  const want = BigInt(Math.round(input.amount * 1e6)) * 10n ** BigInt(Math.max(0, decimals - 6));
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
  return { ok: true };
}
