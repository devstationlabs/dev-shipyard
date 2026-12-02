// What an explorer's answer to a verification request means.
//
// Blockscout either rejects a submission outright (wrong compiler, source
// that does not compile, bytecode that does not match, an address that is
// not a contract yet) or accepts it and verifies in the background. An
// outright rejection is final for that source: polling afterwards can never
// turn it into "verified", so the caller must stop and say why instead of
// spinning for two minutes and then reporting "still pending".

export type VerifyRejection =
  /** The explorer has not indexed the address as a contract yet: retry later. */
  | "not_indexed"
  /** The source, settings or bytecode do not match: retrying the same input fails again. */
  | "mismatch"
  /** Anything else (explorer down, rate limit, timeout): may work on retry. */
  | "transient";

const NOT_INDEXED = /not a smart[- ]?contract|address is not a contract|not (yet )?indexed/i;
const MISMATCH =
  /bytecode|does ?n['o]t match|mismatch|compil(ation|er) (error|failed)|failed to compile|unable to verify|no contract.*(match|found).*source|constructor arguments/i;

export function classifyRejection(status: number, message: string): VerifyRejection {
  if (status === 404 || NOT_INDEXED.test(message)) return "not_indexed";
  if (status === 429 || status >= 500 || status === 0) return "transient";
  if (MISMATCH.test(message)) return "mismatch";
  // Other 4xx answers are about the request itself: the same request will be
  // refused the same way.
  return status >= 400 && status < 500 ? "mismatch" : "transient";
}

/** The message to show for a rejection. */
export function rejectionMessage(kind: VerifyRejection, explorer: string, detail: string): string {
  const why = detail.trim().replace(/\.$/, "");
  switch (kind) {
    case "not_indexed":
      return `${explorer} hasn't indexed this contract yet. Retry in a minute.`;
    case "mismatch":
      return `${explorer} could not match this source to the deployed bytecode${why ? `: ${why}` : ""}. Check the compiler version, optimizer and EVM version.`;
    default:
      return `${explorer} did not accept the request right now${why ? ` (${why})` : ""}. You can retry.`;
  }
}
