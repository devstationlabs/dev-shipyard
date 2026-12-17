import { agentStartMessage, signInChainId } from "./request-auth";

// Getting, and keeping, the access grant from the browser's side.
//
// The grant is an httpOnly cookie the page cannot read, so "do I already have
// one?" is a question only the server can answer. That is the point: a value
// script can read is a value script can steal.
//
// The signer is registered once by the wallet provider rather than passed
// through every call site. Several of the callers -- appgen/build.ts is the
// clearest -- are plain modules with no access to React context, and threading
// a callback through them would put wallet plumbing in code that has no other
// reason to know a wallet exists.

type Signer = (args: { message: string }) => Promise<string>;

let signer: Signer | null = null;
let address: string | null = null;
let chainId: number | null = null;
let inFlight: Promise<boolean> | null = null;

/** Called by the wallet provider when the connection changes. */
export function setGrantSigner(next: {
  address: string | null;
  sign: Signer | null;
  chainId?: number | null;
}) {
  address = next.address;
  signer = next.sign;
  chainId = next.chainId ?? null;
}

/** True when a wallet is connected, so a caller can say why something is
 *  unavailable before the user clicks it. */
export function canRequestGrant(): boolean {
  return !!address && !!signer;
}

/**
 * Make sure this browser holds a grant, asking for a signature if it does not.
 *
 * Concurrent callers share one attempt: two panels starting work at the same
 * moment would otherwise open two wallet prompts for the same signature, and
 * the second one reads as the app malfunctioning.
 */
export async function ensureGrant(): Promise<boolean> {
  if (!address || !signer) return false;
  if (inFlight) return inFlight;

  const current = { address, sign: signer, chainId: signInChainId(chainId) };
  inFlight = (async () => {
    const issuedAt = Date.now();
    const domain = typeof location !== "undefined" ? location.host : "localhost";
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    let signature: string;
    try {
      signature = await current.sign({
        message: agentStartMessage({
          address: current.address,
          issuedAt,
          domain,
          nonce,
          chainId: current.chainId,
        }),
      });
    } catch {
      // Declining is a normal answer, not an error to report twice.
      return false;
    }
    const res = await fetch("/api/access", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        address: current.address,
        signature,
        issuedAt,
        domain,
        nonce,
        chainId: current.chainId,
      }),
    }).catch(() => null);
    return !!res?.ok;
  })();

  try {
    return await inFlight;
  } finally {
    inFlight = null;
  }
}

/**
 * Sign out of the grant `wallet` held: the server clears this browser's
 * cookie and revokes every grant issued so far for that wallet, so a copy of
 * the cookie stops working too. Sent when the wallet disconnects or the
 * account changes. Best effort: if it fails the grant still expires in a day.
 */
export async function revokeGrant(wallet: string): Promise<void> {
  inFlight = null;
  await fetch("/api/access", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet }),
    // Survives the page being closed or navigated away from.
    keepalive: true,
  }).catch(() => undefined);
}

/**
 * Fetch an endpoint that needs a grant, obtaining one only if the server says
 * it is missing.
 *
 * Reactive rather than eager on purpose. Asking for a signature up front would
 * prompt people who are only reading, and the server is the only thing that
 * knows whether the cookie it issued is still valid. One retry, never a loop:
 * a second 401 means the signature was refused or is not accepted, and
 * retrying that forever is how an app ends up spamming wallet prompts.
 */
export async function fetchWithGrant(input: string, init?: RequestInit): Promise<Response> {
  const first = await fetch(input, init);
  if (first.status !== 401) return first;

  const body = (await first
    .clone()
    .json()
    .catch(() => null)) as { reason?: string } | null;
  if (body?.reason !== "no_grant") return first;

  if (!(await ensureGrant())) return first;
  return fetch(input, init);
}
