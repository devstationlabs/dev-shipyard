// Getting, and keeping, the Coding Agent's session from the browser's side.
//
// The session is an httpOnly cookie the page cannot read, so "do I already
// have one?" is a question only the server can answer. It comes from the
// DevStation account session (the same accounts as the hackathon site): POST
// /api/agent/session asks the server to look at that session and seal the
// account into the agent's cookie. useAuth calls it at sign-in and every few
// minutes while the page is open, so the cookie never outlives the account
// session or lags behind a switch of account.

let inFlight: Promise<boolean> | null = null;

/** On the waitlist: signed in, but the Coding Agent is closed or full. null
 *  once the account has access. */
export interface WaitlistPlace {
  place: number;
  email: string;
}
let gateListener: ((w: WaitlistPlace | null) => void) | null = null;
/** On the waitlist right now: requests that need a session are not retried
 *  (the waitlist screen asks again at its own pace). */
let waiting = false;
const tellGate = (w: WaitlistPlace | null) => {
  waiting = w !== null;
  gateListener?.(w);
};

/** Called by the sign-in store, to show the waitlist when it applies. */
export function setGateListener(next: ((w: WaitlistPlace | null) => void) | null) {
  gateListener = next;
}

let signedIn = false;

/** Called by the sign-in store when a session starts or ends. */
export function setSignedIn(next: boolean) {
  signedIn = next;
}

/** True when someone is signed in, so a caller can say why something is
 *  unavailable before the user clicks it. */
export function canRequestGrant(): boolean {
  return signedIn;
}

/** Ask for the agent session from the account session. Concurrent callers
 *  share one attempt. */
export async function ensureGrant(): Promise<boolean> {
  if (inFlight) return inFlight;
  if (!signedIn) return false;
  inFlight = (async () => {
    const res = await fetch("/api/agent/session", {
      method: "POST",
      credentials: "same-origin",
    }).catch(() => null);
    if (res?.ok) tellGate(null);
    else if (res?.status === 403) {
      const body = (await res.json().catch(() => null)) as {
        reason?: string;
        place?: number;
        email?: string;
      } | null;
      if (body?.reason === "waitlisted") {
        tellGate({ place: Number(body.place) || 1, email: body.email ?? "" });
      }
    }
    return !!res?.ok;
  })();
  try {
    return await inFlight;
  } finally {
    inFlight = null;
  }
}

/** Drop the agent session (sign-out). */
export async function dropGrant(): Promise<void> {
  tellGate(null);
  await fetch("/api/agent/session", { method: "DELETE", credentials: "same-origin" }).catch(
    () => undefined,
  );
}

/**
 * Fetch an endpoint that needs the session, renewing it once if the server
 * says it is missing or belongs to another account. One retry, never a loop.
 */
export async function fetchWithGrant(input: string, init?: RequestInit): Promise<Response> {
  const first = await fetch(input, init);
  if (first.status !== 401 && first.status !== 403) return first;

  const body = (await first
    .clone()
    .json()
    .catch(() => null)) as { reason?: string } | null;
  // Access taken away since this session began: the waitlist, not an error.
  if (first.status === 403 && body?.reason === "waitlisted") {
    if (!waiting) void ensureGrant();
    return first;
  }
  if (waiting) return first;
  const missing = first.status === 401 && body?.reason === "no_grant";
  const stale = first.status === 403 && body?.reason === "owner_mismatch";
  if (!missing && !stale) return first;

  if (!(await ensureGrant())) return first;
  return fetch(input, init);
}
