import { QIE_FAUCET_URL } from "@/lib/chains";
import { signTestnetFundsRequest } from "./connector";

// Asking DevStation for free test QIE: see routes/api.testnet-drip.ts.
//
// Only when someone asks (the "Get test QIE" button), never on its own: a
// drip to every new wallet spent test QIE on wallets that were never used.
// The request is signed by the wallet being funded. The DevStation wallet
// signs it itself; an external wallet (QIE Wallet, MetaMask) is passed in as
// `sign` and shows its own signature prompt.

export type DripResult =
  /** Sent; `confirmed` once its receipt arrived. amountWei is what was sent
   *  (DevStation's drip, or what QIE's faucet said it sent). */
  | { status: "sent"; amountWei: string; txHash: string; confirmed: boolean }
  | { status: "already-funded" }
  | { status: "unavailable"; message: string; faucetPage?: string };

const FAUCET_PAGE = QIE_FAUCET_URL;

/** Signs the drip request for a moment in time, as the wallet to fund. */
export type DripSigner = (issuedAt: number) => Promise<{ address: string; signature: string }>;

export async function requestTestnetFunds(
  sign: DripSigner = signTestnetFundsRequest,
): Promise<DripResult> {
  const issuedAt = Date.now();
  let address: string;
  let signature: string;
  try {
    ({ address, signature } = await sign(issuedAt));
  } catch (e) {
    const declined =
      (e as { code?: number; name?: string })?.code === 4001 ||
      (e as { name?: string })?.name === "UserRejectedRequestError";
    return {
      status: "unavailable",
      message: declined ? "The signature was declined." : "The wallet could not sign the request.",
      faucetPage: FAUCET_PAGE,
    };
  }
  try {
    const res = await fetch("/api/testnet-drip", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ address, signature, issuedAt }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      funded?: boolean;
      confirmed?: boolean;
      amountWei?: string;
      txHash?: string;
      message?: string;
    };
    if (res.ok && body.ok) {
      return body.funded
        ? {
            status: "sent",
            amountWei: body.amountWei ?? "0",
            txHash: body.txHash ?? "",
            confirmed: body.confirmed === true,
          }
        : { status: "already-funded" };
    }
    return {
      status: "unavailable",
      message: body.message ?? "Free test QIE is not available right now.",
      faucetPage: FAUCET_PAGE,
    };
  } catch {
    return {
      status: "unavailable",
      message: "DevStation could not be reached.",
      faucetPage: FAUCET_PAGE,
    };
  }
}
