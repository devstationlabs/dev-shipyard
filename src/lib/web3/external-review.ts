import { approvalScreenAvailable, askApproval } from "@/lib/burner/approval";

// DevStation's review before an external wallet's own confirmation.
//
// MetaMask and QIE Wallet show their own pop-up for every transaction, but it
// is the wallet's generic view: a contract address, a hex amount, a fee. The
// review screen DevStation shows for its built-in wallet (network in colour,
// the contract by name and whether its source is verified, the decoded call,
// the cost, and warnings for approvals and transactions that would fail) now
// comes first for these wallets too. "Continue" hands the request to the
// wallet, which still asks the person to confirm: DevStation adds a step, it
// never removes the wallet's own.
//
// Only transactions are reviewed. Messages (sign-in requests) go straight to
// the wallet, which shows their text plainly; a second prompt there would be
// friction without information.

const REVIEWED = new Set(["eth_sendTransaction"]);

type Request = (args: { method: string; params?: unknown }) => Promise<unknown>;
type Provider = { request: Request };

/** Providers already wrapped, with the name to show for them. Kept here
 *  rather than as a property on the provider, so a sealed provider object
 *  cannot end up wrapped twice, and so the name follows whichever connector
 *  (MetaMask, QIE Wallet, "Injected") last reached the same object. */
const wrapped = new WeakMap<object, { name: string }>();

/** EIP-1193 "user rejected", which wagmi and viem map to UserRejectedRequestError. */
function rejected(): Error {
  return Object.assign(new Error("User rejected the request."), { code: 4001 });
}

async function chainIdOf(request: Request): Promise<number> {
  try {
    return Number(await request({ method: "eth_chainId" }));
  } catch {
    return 0;
  }
}

async function senderOf(request: Request, params: unknown[]): Promise<string> {
  const from = (params[0] as { from?: string } | undefined)?.from;
  if (from) return from;
  try {
    const [account] = (await request({ method: "eth_accounts" })) as string[];
    return account ?? "";
  } catch {
    return "";
  }
}

/**
 * Put DevStation's review in front of a wallet provider's transactions.
 * Safe to call repeatedly: a provider is wrapped once, and its display name is
 * updated each time. Returns false when the provider cannot be wrapped
 * (frozen objects), in which case the wallet's own confirmation is all there
 * is, exactly as before.
 */
export function addReview(
  provider: unknown,
  walletName: string,
  ask: typeof askApproval = askApproval,
): boolean {
  const p = provider as Provider | null;
  if (!p || typeof p.request !== "function") return false;
  const known = wrapped.get(p);
  if (known) {
    known.name = walletName;
    return true;
  }
  const slot = { name: walletName };
  const original: Request = p.request.bind(p);
  const reviewed: Request = async (args) => {
    if (REVIEWED.has(args.method)) {
      const params = Array.isArray(args.params) ? args.params : [];
      const [chainId, from] = await Promise.all([chainIdOf(original), senderOf(original, params)]);
      // Checked after the awaits, right before asking: no review screen on
      // the page means the wallet's own confirmation, as before, rather than
      // refusing a transaction nobody was shown.
      if (approvalScreenAvailable()) {
        const ok = await ask(args.method, params, chainId, from, slot.name);
        if (!ok) throw rejected();
      }
    }
    return original(args);
  };
  try {
    p.request = reviewed;
  } catch {
    return false;
  }
  if (p.request !== reviewed) return false;
  wrapped.set(p, slot);
  return true;
}
