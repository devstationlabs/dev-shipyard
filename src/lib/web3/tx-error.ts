// A wallet or RPC error as one readable sentence.
//
// viem's error messages carry the full request: for a deploy that is the
// whole contract bytecode, thousands of hex characters, which ended up in a
// toast when someone simply pressed Reject. This keeps the part a person can
// act on.

type ErrLike = {
  name?: string;
  code?: number;
  shortMessage?: string;
  message?: string;
  cause?: unknown;
};

const MAX = 200;

/** True when the person declined the request in their wallet. */
export function isUserRejection(err: unknown): boolean {
  for (let e = err as ErrLike | undefined, i = 0; e && i < 8; e = e.cause as ErrLike, i++) {
    if (e.code === 4001 || e.name === "UserRejectedRequestError") return true;
  }
  return false;
}

export function txErrorMessage(err: unknown, fallback: string): string {
  if (isUserRejection(err)) return "Cancelled: the request was rejected in the wallet.";
  const e = err as ErrLike | undefined;
  const text = e?.shortMessage || e?.message?.split("\n")[0] || "";
  if (!text.trim()) return fallback;
  return text.length > MAX ? `${text.slice(0, MAX)}…` : text;
}
