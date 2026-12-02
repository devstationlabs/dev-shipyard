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

/** Every way a wallet might read this parameter as message bytes.
 *
 *  Wallets are lenient: MetaMask treats unprefixed and `0X`-prefixed hex as
 *  bytes, and swaps the parameters when the first one looks like an address.
 *  Checking only the shape this code expected let a preview pass the sign-in
 *  message in any of those other shapes, so every string parameter is read
 *  every way. */
function readings(param: string): string[] {
  const out = [param];
  const hex = param.replace(/^0x/i, "");
  if (hex.length > 0 && hex.length % 2 === 0 && /^[0-9a-f]+$/i.test(hex)) {
    try {
      const bytes = hex.match(/../g)!.map((h) => parseInt(h, 16));
      out.push(new TextDecoder().decode(new Uint8Array(bytes)));
    } catch {
      /* not text */
    }
  }
  return out;
}

const ADDRESS = /^0x[0-9a-f]{40}$/i;

/** The message text a personal_sign request carries, best reading first. */
function personalSignText(params: unknown[]): string {
  const strings = params.filter((p): p is string => typeof p === "string");
  const message = strings.find((p) => !ADDRESS.test(p)) ?? strings[0] ?? "";
  const all = readings(message);
  return all[all.length - 1] ?? message;
}

const AUTH_MARKERS =
  /devstation|wants you to sign in with|sign in with your ethereum account|gas top-up request/i;

/** Typed data in whichever form it arrived: a JSON string or an object. */
function typedDataOf(params: unknown[]): {
  primaryType?: unknown;
  types?: Record<string, unknown>;
  domain?: { name?: unknown; verifyingContract?: unknown; chainId?: unknown };
} | null {
  for (const p of params) {
    let value: unknown = p;
    if (typeof p === "string") {
      if (ADDRESS.test(p)) continue;
      try {
        value = JSON.parse(p);
      } catch {
        continue;
      }
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const v = value as { primaryType?: unknown; types?: unknown };
      if (v.primaryType !== undefined || v.types !== undefined) return value as never;
    }
  }
  return null;
}

/** Typed-data approvals that hand spending, trading or execution rights to
 *  whoever holds the signature, with no transaction for the user to see:
 *  permits, EIP-3009 transfer authorisations, relayed and Safe transactions,
 *  orders and intents. Broad on purpose; an app preview that needs one of
 *  these is better tested with a wallet outside DevStation. */
const RISKY_TYPED =
  /permit|order|approv|delegat|allowance|authoriz|transfer|forward|safetx|metatx|meta_tx|withdraw|execut|call|relay|intent|swap/i;

/**
 * Why a preview may not make this request at all, or null.
 *
 * DevStation's own sign-in and top-up messages are refused outright: a
 * preview has no reason to ask for them, and a captured one is a 24h grant to
 * the user's purchases, sites and workspaces. Token permits and other
 * off-chain approvals are refused too. A request whose parameters cannot be
 * read is refused rather than passed on, because the wallet may read it in a
 * way this code did not.
 */
/**
 * Why code running outside DevStation (an app preview, the Remix IDE) may not
 * ask for this signature, or null: DevStation's own sign-in and gas top-up
 * messages. Users approve those routinely, and a captured one is a 24-hour
 * session as them (their purchases, sites and workspaces).
 */
export function devStationSignatureProblem(method: string, params: unknown[]): string | null {
  if (method === "personal_sign") {
    for (const p of params) {
      if (typeof p === "string" && readings(p).some((text) => AUTH_MARKERS.test(text))) {
        return "Only DevStation itself can ask for a DevStation sign-in signature.";
      }
    }
  }
  if (method === "eth_signTypedData_v4" || method === "eth_signTypedData_v3") {
    const typed = typedDataOf(params);
    if (typed && AUTH_MARKERS.test(String(typed.domain?.name ?? ""))) {
      return "Only DevStation itself can ask for a DevStation signature.";
    }
  }
  return null;
}

export function previewRequestProblem(method: string, params: unknown[]): string | null {
  if (method === "personal_sign") {
    if (params.length < 1 || params.length > 3 || params.some((p) => typeof p !== "string")) {
      return "That signature request could not be read.";
    }
    for (const p of params as string[]) {
      if (readings(p).some((text) => AUTH_MARKERS.test(text))) {
        return "A preview cannot ask for a DevStation sign-in signature.";
      }
    }
  }
  if (method === "eth_signTypedData_v4") {
    const typed = typedDataOf(params);
    if (!typed) return "That signature request could not be read.";
    const typeNames = [String(typed.primaryType ?? ""), ...Object.keys(typed.types ?? {})];
    if (typeNames.some((name) => RISKY_TYPED.test(name))) {
      return "A preview cannot ask for a permit or approval signature.";
    }
    if (AUTH_MARKERS.test(String(typed.domain?.name ?? ""))) {
      return "A preview cannot ask for a DevStation signature.";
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
  const typed = typedDataOf(params);
  return [
    "sign structured data",
    typed?.primaryType ? `type ${String(typed.primaryType)}` : "",
    typed?.domain?.name ? `for ${String(typed.domain.name)}` : "",
    typed?.domain?.verifyingContract ? `(contract ${String(typed.domain.verifyingContract)})` : "",
  ]
    .filter(Boolean)
    .join(" ");
}
