// What an app running in the preview may ask the user's wallet for.
//
// Kept apart from PreviewFrame so it can be tested without a DOM.

/** Methods that sign or send. Each is shown to the user by DevStation before
 *  it reaches the wallet, because the wallet itself will display DevStation's
 *  own origin: without this the page inside the preview, which is code the
 *  user did not write, borrows DevStation's name for whatever it asks. */
export const SIGNING_METHODS = new Set([
  "eth_sendTransaction",
  "personal_sign",
  "eth_signTypedData_v4",
]);

/** Text of a personal_sign message, whichever way it was encoded. */
function personalSignText(params: unknown[]): string {
  const raw = params.find((p) => typeof p === "string" && !/^0x[0-9a-fA-F]{40}$/.test(p));
  if (typeof raw !== "string") return "";
  if (/^0x([0-9a-fA-F]{2})*$/.test(raw)) {
    try {
      const bytes = raw
        .slice(2)
        .match(/../g)!
        .map((h) => parseInt(h, 16));
      return new TextDecoder().decode(new Uint8Array(bytes));
    } catch {
      return raw;
    }
  }
  return raw;
}

/**
 * Why a preview may not make this request at all, or null.
 *
 * DevStation's own sign-in and top-up messages are refused outright: a
 * preview has no reason to ask for them, and a captured one is a 24h grant to
 * the user's purchases, sites and workspaces. Token permits are refused too:
 * they hand spending rights to whoever holds the signature, with no
 * transaction for the user to see.
 */
export function previewRequestProblem(method: string, params: unknown[]): string | null {
  if (method === "personal_sign") {
    const text = personalSignText(params);
    if (/devstation|sign in with your ethereum account/i.test(text)) {
      return "A preview cannot ask for a DevStation sign-in signature.";
    }
  }
  if (method === "eth_signTypedData_v4") {
    const raw = params.find((p) => typeof p === "string" && p.trim().startsWith("{"));
    let primaryType = "";
    try {
      primaryType = String(
        (JSON.parse(String(raw ?? "{}")) as { primaryType?: unknown }).primaryType ?? "",
      );
    } catch {
      return "That signature request could not be read.";
    }
    if (/permit/i.test(primaryType)) {
      return "A preview cannot ask for a token permit signature.";
    }
  }
  return null;
}

export function describeRequest(method: string, params: unknown[]): string {
  if (method === "eth_sendTransaction") {
    const tx = (params[0] ?? {}) as { to?: string; value?: string; data?: string };
    return `send a transaction to ${tx.to ?? "a new contract"}${tx.value && tx.value !== "0x0" ? ` with value ${tx.value}` : ""}`;
  }
  if (method === "personal_sign")
    return `sign this message:\n\n${personalSignText(params).slice(0, 400)}`;
  return "sign structured data";
}
