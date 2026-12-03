// Is a .qie ID fit to receive a prize? QIE's documented check, used where a
// prize must go only to a KYC-verified QIE ID (QIE Hackathon 4):
//
//   1. It is a QIE ID: "label.qie".
//   2. QIE says its owner completed KYC:
//        GET https://sdk-live.qie.digital/api/v1/domains/public/verified/<name>
//        -> { status: "SUCCESS", data: { identifier, walletAddress, verified } }
//      (docs.qie.digital, QIE ID > Names > Domain API; public, no key,
//      30 requests a minute per IP).
//   3. The name resolves on chain, through QIE's record stores, to the same
//      wallet QIE's API names. The prize goes to that wallet.
//
// Every failure refuses: an outage, a rate limit or an answer that cannot be
// read never counts as verified.
//
// Pure: the HTTP call and the chain lookup are passed in, so this is tested
// without the network (kyc.server.ts supplies the real ones).

import { plausibleName } from "./official";

export const QIE_ID_VERIFIED_API = "https://sdk-live.qie.digital/api/v1/domains/public/verified/";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ZERO = "0x0000000000000000000000000000000000000000";

export interface VerifiedQieId {
  /** The name, lower-case: "label.qie". */
  qieId: string;
  /** The wallet it resolves to, where the prize is paid. */
  address: string;
}

export type KycCheck = ({ ok: true } & VerifiedQieId) | { ok: false; message: string };

export interface KycDeps {
  fetcher: typeof fetch;
  /** Where the name points on chain; null when it resolves nowhere. Throws
   *  when the chain could not be asked. */
  forward: (name: string) => Promise<{ address: string } | null>;
  timeoutMs?: number;
}

/** "Alice.QIE " -> "alice.qie"; null unless it is a QIE ID. */
export function normaliseQieId(raw: string): string | null {
  const name = raw.trim().toLowerCase();
  return plausibleName(name) ? name : null;
}

export async function checkKycQieId(raw: string, deps: KycDeps): Promise<KycCheck> {
  const qieId = normaliseQieId(raw);
  if (!qieId)
    return {
      ok: false,
      message: "Enter a QIE ID, like yourname.qie. A wallet address is not accepted.",
    };

  let body: unknown;
  try {
    const res = await deps.fetcher(`${QIE_ID_VERIFIED_API}${encodeURIComponent(qieId)}`, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(deps.timeoutMs ?? 8000),
    });
    if (res.status === 429)
      return { ok: false, message: "QIE's verification service is busy. Try again in a minute." };
    if (!res.ok)
      return {
        ok: false,
        message: "QIE's verification service could not check that QIE ID. Try again shortly.",
      };
    body = await res.json();
  } catch {
    return {
      ok: false,
      message: "QIE's verification service could not be reached. Try again shortly.",
    };
  }

  const data = (body as { status?: unknown; data?: Record<string, unknown> } | null)?.data;
  if ((body as { status?: unknown } | null)?.status !== "SUCCESS" || !data)
    return { ok: false, message: "QIE's verification service gave an answer we could not read." };
  const wallet = typeof data.walletAddress === "string" ? data.walletAddress : "";
  if (!ADDRESS.test(wallet) || wallet.toLowerCase() === ZERO)
    return { ok: false, message: `${qieId} is not a registered QIE ID.` };
  if (data.verified !== true)
    return {
      ok: false,
      message: `${qieId} has not completed KYC with QIE. Complete it at id.qie.digital, then try again.`,
    };

  let target: { address: string } | null;
  try {
    target = await deps.forward(qieId);
  } catch {
    return {
      ok: false,
      message: "QIE Mainnet could not be reached to resolve that QIE ID. Try again.",
    };
  }
  if (!target || !ADDRESS.test(target.address))
    return { ok: false, message: `${qieId} does not resolve to a wallet on QIE Mainnet.` };
  if (target.address.toLowerCase() !== wallet.toLowerCase())
    return {
      ok: false,
      message: `${qieId} resolves on chain to a different wallet than QIE's KYC record. Update its records at id.qie.digital.`,
    };
  return { ok: true, qieId, address: target.address };
}
