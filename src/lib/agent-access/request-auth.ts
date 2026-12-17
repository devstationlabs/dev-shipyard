import { getAddress } from "viem";

// Proof that whoever started an agent run controls the wallet they claim.
//
// /api/agent had no authentication at all. Anyone who could reach the site
// could start turns that spend the operator's model credits and execute
// model-chosen commands on the runner host. The only control was an in-memory
// IP rate limit, and rateLimit.server.ts says in its own header that it is
// friction rather than a boundary: it is per-instance and resets on a cold
// start.
//
// A signature is the control this codebase already uses for the other endpoint
// that spends real resources (lib/sponsor/request-auth.ts). It costs no gas,
// it cannot be replayed onto another project or after five minutes, and it
// gives every job an owner, which is what the job-claim cookie then binds to.
//
// Shared by the client that signs and the server that verifies, so the exact
// bytes can never drift apart.

/** Long enough for a slow hardware wallet, short enough that a signature
 *  captured from a log is not useful later. */
export const AGENT_SIG_TTL_MS = 5 * 60 * 1000;

/** Allowance for the user's clock running ahead of the server's. */
const CLOCK_SKEW_MS = 60 * 1000;

/**
 * The exact message a wallet signs to obtain a grant, in EIP-4361
 * (Sign-In with Ethereum) form.
 *
 * The domain is bound into the message, and the server checks it against the
 * host the request arrived at. Wallets that understand EIP-4361 also compare
 * it with the page asking for the signature and warn on a mismatch, so a
 * phishing page, or an app preview relaying the request, cannot pass it off
 * as DevStation's. The nonce makes each signature single-use; the timestamp
 * makes it expire. It says plainly that it authorises no transfer.
 */
export function agentStartMessage(params: {
  address: string;
  issuedAt: number;
  domain: string;
  nonce: string;
  /** The network the wallet is on when it signs: QIE Testnet or Mainnet. */
  chainId?: SignInChainId;
}): string {
  return [
    `${params.domain} wants you to sign in with your Ethereum account:`,
    // EIP-4361 requires the checksummed form; wallets that parse the message
    // reject anything else and fall back to showing it as plain text.
    getAddress(params.address),
    "",
    "DevStation agent run. Signing this proves you control this wallet, so runs can be billed and attributed to you. It costs no gas and authorises no transfer.",
    "",
    `URI: https://${params.domain}`,
    "Version: 1",
    `Chain ID: ${params.chainId ?? QIE_MAINNET_CHAIN_ID}`,
    `Nonce: ${params.nonce}`,
    `Issued At: ${new Date(params.issuedAt).toISOString()}`,
  ].join("\n");
}

/** The chains a sign-in message may name. EIP-4361 asks for the chain the
 *  wallet is on, and wallets that check it warn when it differs, so a wallet
 *  on QIE Testnet signs a message that says 1983, not Mainnet's 1990. */
export const SIGN_IN_CHAIN_IDS = [1983, 1990] as const;
export type SignInChainId = (typeof SIGN_IN_CHAIN_IDS)[number];
const QIE_MAINNET_CHAIN_ID: SignInChainId = 1990;

/** The chain to name in the message: the wallet's own when it is a QIE
 *  network, otherwise Mainnet (what every message said before). */
export function signInChainId(chainId: number | null | undefined): SignInChainId {
  return (SIGN_IN_CHAIN_IDS as readonly number[]).includes(chainId ?? 0)
    ? (chainId as SignInChainId)
    : QIE_MAINNET_CHAIN_ID;
}

/** EIP-4361 nonces are at least 8 alphanumerics. */
export const NONCE_PATTERN = /^[A-Za-z0-9]{16,64}$/;

export type AgentAuthProblem = "expired" | "future" | "bad_signature";

export const AGENT_AUTH_MESSAGE: Record<AgentAuthProblem, string> = {
  expired: "That request expired. Try again.",
  future: "Your device clock looks wrong. Check it and try again.",
  bad_signature: "Could not verify that signature came from your wallet.",
};

/** Timestamp window check, split out so it is unit-testable without crypto. */
export function issuedAtProblem(issuedAt: number, now = Date.now()): AgentAuthProblem | null {
  if (!Number.isFinite(issuedAt)) return "expired";
  if (issuedAt > now + CLOCK_SKEW_MS) return "future";
  if (now - issuedAt > AGENT_SIG_TTL_MS) return "expired";
  return null;
}
