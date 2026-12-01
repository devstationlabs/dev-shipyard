// QIE's own testnet faucet (qie.digital/faucet), used when DevStation's faucet
// wallet cannot pay: not set up, too low, or over today's budget. QIE sends 2
// test QIE, once per wallet per 24 hours.
//
// Its API serves QIE's own page only (no CORS for other sites), so DevStation's
// server calls it, after the same checks as its own faucet: a signature from
// the wallet being funded, per-wallet, per-IP and global limits, and nothing
// for a wallet that already holds enough. The page's `website` field is a
// form trap for bots and is always sent empty.

import { parseEther, type Hex } from "viem";

export const QIE_FAUCET_API = "https://www.qie.digital/api/faucet";

export type QieFaucetClaim =
  | { ok: true; hash: Hex; amountWei: bigint }
  | { ok: false; message: string; limited: boolean };

function amountWei(raw: unknown): bigint {
  try {
    return parseEther(String(raw ?? "2").replace(/,/g, ""));
  } catch {
    return parseEther("2");
  }
}

/** True when QIE's faucet says it is ready to send; null if it cannot be asked. */
export async function qieFaucetReady(fetcher: typeof fetch = fetch): Promise<boolean | null> {
  try {
    const res = await fetcher(QIE_FAUCET_API, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(5_000),
    });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; status?: string } | null;
    if (!res.ok || !body) return null;
    return body.ok === true && body.status === "ready";
  } catch {
    return null;
  }
}

export async function claimFromQieFaucet(
  address: string,
  fetcher: typeof fetch = fetch,
): Promise<QieFaucetClaim> {
  let res: Response;
  try {
    res = await fetcher(QIE_FAUCET_API, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ address, website: "" }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { ok: false, message: "QIE's faucet could not be reached.", limited: false };
  }
  const body = (await res.json().catch(() => null)) as {
    ok?: boolean;
    hash?: unknown;
    amount?: unknown;
    error?: unknown;
    message?: unknown;
  } | null;
  if (
    res.ok &&
    body?.ok === true &&
    typeof body.hash === "string" &&
    /^0x[0-9a-f]{64}$/i.test(body.hash)
  ) {
    return { ok: true, hash: body.hash as Hex, amountWei: amountWei(body.amount) };
  }
  const said = [body?.message, body?.error].find((v) => typeof v === "string" && v.trim()) as
    | string
    | undefined;
  return {
    ok: false,
    message: said ? `QIE's faucet: ${said.trim().slice(0, 200)}` : "QIE's faucet did not send.",
    limited: res.status === 429 || /once|24|already|limit|wait/i.test(said ?? ""),
  };
}
