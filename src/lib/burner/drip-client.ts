import { QIE_FAUCET_URL } from "@/lib/chains";
import { signTestnetFundsRequest } from "./connector";

// Asking DevStation for free test QIE for the built-in wallet: see
// routes/api.testnet-drip.ts.

export type DripResult =
  | { status: "funded"; amountWei: string; txHash: string }
  | { status: "already-funded" }
  | { status: "unavailable"; message: string; faucetPage?: string };

const FAUCET_PAGE = QIE_FAUCET_URL;

export async function requestTestnetFunds(): Promise<DripResult> {
  const issuedAt = Date.now();
  let address: string;
  let signature: string;
  try {
    ({ address, signature } = await signTestnetFundsRequest(issuedAt));
  } catch {
    return { status: "unavailable", message: "The wallet is locked.", faucetPage: FAUCET_PAGE };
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
      amountWei?: string;
      txHash?: string;
      message?: string;
    };
    if (res.ok && body.ok) {
      return body.funded
        ? { status: "funded", amountWei: body.amountWei ?? "0", txHash: body.txHash ?? "" }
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
